// Fachada tipada del KV sobre un KvDriver: validación de entradas, decodificación,
// listas con cursores opacos, constructor de atómicas, watch y colas.

import { compareBytes, encodeText, fromBase64Url, decodeText, toBase64Url } from './bytes.ts';
import { sleep } from './async.ts';
import { KvError } from './errors.ts';
import { decodeKey, encodeKey, keyAfter, prefixRange, type KeyRange } from './keys.ts';
import type { KvDriver } from './driver.ts';
import { isLive, type AtomicPlan, type MutationSpec, type RawEntry } from './engine.ts';
import { createQueueOps } from './queue.ts';
import { decodeValue, encodeValue } from './value.ts';
import {
  LIMITS,
  VERSIONSTAMP_PATTERN,
  type AtomicBuilder,
  type AtomicResult,
  type Check,
  type Entry,
  type EnqueueOptions,
  type Key,
  type KvListing,
  type KvStore,
  type ListOptions,
  type ListSelector,
  type QueueHandler,
  type QueueListener,
  type QueueOptions,
  type SetOptions,
  type Versionstamp,
  type WatchEvent,
  type WatchOptions,
} from './types.ts';

export interface KvStoreOptions {
  // Reloj en milisegundos. Permite tests deterministas de TTL y colas.
  readonly clock?: () => number;
}

const CURSOR_VERSION = 1;
const DEFAULT_BATCH = 100;
const DEFAULT_WATCH_POLL_MS = 100;

export function createKvStore(driver: KvDriver, options: KvStoreOptions = {}): KvStore {
  const clock = options.clock ?? Date.now;

  const toEntry = <T>(key: Key, raw: RawEntry): Entry<T> => ({
    key,
    value: decodeValue(raw.value) as T,
    versionstamp: raw.versionstamp,
  });

  const store: KvStore = {
    driver: driver.name,

    async get<T = unknown>(key: Key): Promise<Entry<T> | null> {
      const [raw] = await driver.read([encodeKey(key)]);
      return isLive(raw, clock()) ? toEntry<T>(key, raw) : null;
    },

    async getMany<T = unknown>(keys: readonly Key[]): Promise<(Entry<T> | null)[]> {
      const rows = await driver.read(keys.map((key) => encodeKey(key)));
      const now = clock();
      return keys.map((key, i) => {
        const raw = rows[i];
        return isLive(raw, now) ? toEntry<T>(key, raw) : null;
      });
    },

    async set(key: Key, value: unknown, setOptions?: SetOptions): Promise<Versionstamp> {
      const bytes = encodeKey(key);
      const data = encodeValue(value);
      assertValueSize(data.length);
      const now = clock();
      return driver.put(bytes, data, expiryFor(setOptions?.expireIn, now), now);
    },

    async delete(key: Key): Promise<void> {
      await driver.remove(encodeKey(key));
    },

    list<T = unknown>(selector: ListSelector, listOptions: ListOptions = {}): KvListing<T> {
      return createListing<T>(selector, listOptions);
    },

    atomic(): AtomicBuilder {
      return new AtomicBuilderImpl(driver, clock);
    },

    watch(keys: readonly Key[], watchOptions: WatchOptions = {}): AsyncIterable<WatchEvent> {
      return watchKeys(keys, watchOptions);
    },

    async enqueue(value: unknown, enqueueOptions?: EnqueueOptions): Promise<string> {
      return queue.enqueue(value, enqueueOptions ?? {});
    },

    listenQueue(handler: QueueHandler, queueOptions?: QueueOptions): QueueListener {
      if (driver.features.atomic === 'none') {
        throw new KvError('unsupported', `${driver.name}: las colas requieren operaciones atómicas`);
      }
      const listener = queue.listen(handler, queueOptions ?? {});
      listeners.add(listener);
      void listener.done.then(() => listeners.delete(listener));
      return listener;
    },

    async close(): Promise<void> {
      // Cerrar el almacén detiene los watchers y los listeners que sigan activos antes de cerrar el driver.
      closed = true;
      await Promise.all([...listeners].map((listener) => listener.stop()));
      await driver.close();
    },
  };

  const listeners = new Set<QueueListener>();
  let closed = false;

  const queue = createQueueOps(store, clock);

  function createListing<T>(selector: ListSelector, listOptions: ListOptions): KvListing<T> {
    const reverse = listOptions.reverse ?? false;
    if (reverse && !driver.features.reverse) {
      throw new KvError('unsupported', `${driver.name}: la lista inversa no está soportada`);
    }
    const limit = listOptions.limit === undefined ? Number.POSITIVE_INFINITY : positiveInt(listOptions.limit, 'limit');
    const batch = boundedInt(listOptions.batchSize ?? DEFAULT_BATCH, 1, LIMITS.maxListBatch, 'batchSize');
    const range = selectorRange(selector);
    let from = range.start;
    let to = range.end;
    let cursor: string | null = listOptions.cursor ?? null;
    if (listOptions.cursor !== undefined) {
      const position = decodeCursor(listOptions.cursor, reverse);
      if (!inRange(position, range)) throw new KvError('invalid_cursor', 'el cursor queda fuera del selector');
      if (reverse) to = position;
      else from = keyAfter(position);
    }

    async function* generate(): AsyncGenerator<Entry<T>> {
      let emitted = 0;
      while (emitted < limit) {
        const rows = await driver.scan({ start: from, end: to }, { reverse, limit: batch });
        for (const row of rows) {
          if (!isLive(row.entry, clock())) continue;
          yield toEntry<T>(decodeKey(row.key), row.entry);
          emitted++;
          cursor = encodeCursor(row.key, reverse);
          if (emitted >= limit) return;
        }
        if (rows.length < batch) break;
        const last = rows[rows.length - 1]?.key;
        if (last === undefined) break;
        if (reverse) to = last;
        else from = keyAfter(last);
      }
      cursor = null;
    }

    return {
      get cursor(): string | null {
        return cursor;
      },
      [Symbol.asyncIterator]: () => generate(),
    };
  }

  async function* watchKeys(keys: readonly Key[], watchOptions: WatchOptions): AsyncGenerator<WatchEvent> {
    const encoded = keys.map((key) => encodeKey(key));
    const interval = watchOptions.pollIntervalMs ?? DEFAULT_WATCH_POLL_MS;
    if (!(interval > 0)) throw new KvError('invalid_option', 'pollIntervalMs debe ser positivo');
    const signal = watchOptions.signal;
    let previous: (Versionstamp | null)[] | null = null;
    while (!closed && !signal?.aborted) {
      const rows = await driver.read(encoded);
      const now = clock();
      const live = rows.map((raw) => (isLive(raw, now) ? raw : null));
      const current = live.map((raw) => raw?.versionstamp ?? null);
      if (previous === null) {
        if (watchOptions.initial) {
          for (const [i, key] of keys.entries()) {
            const raw = live[i] ?? null;
            yield { key, entry: raw === null ? null : toEntry(key, raw) };
          }
        }
      } else {
        for (const [i, key] of keys.entries()) {
          if (current[i] === previous[i]) continue;
          const raw = live[i] ?? null;
          yield { key, entry: raw === null ? null : toEntry(key, raw) };
        }
      }
      previous = current;
      await sleep(interval, signal);
    }
  }

  return store;
}

class AtomicBuilderImpl implements AtomicBuilder {
  private readonly driver: KvDriver;
  private readonly clock: () => number;
  private readonly checks: Array<{ key: Uint8Array; versionstamp: Versionstamp | null }> = [];
  private readonly mutations: Array<
    | { type: 'set'; key: Uint8Array; value: Uint8Array; ttlMs: number | null }
    | { type: 'delete'; key: Uint8Array }
    | { type: 'sum' | 'min' | 'max'; key: Uint8Array; operand: bigint }
  > = [];

  constructor(driver: KvDriver, clock: () => number) {
    this.driver = driver;
    this.clock = clock;
  }

  check(...checks: Check[]): AtomicBuilder {
    for (const check of checks) {
      if (check.versionstamp !== null && !VERSIONSTAMP_PATTERN.test(check.versionstamp)) {
        throw new KvError('invalid_option', 'versionstamp inválido en check');
      }
      this.checks.push({ key: encodeKey(check.key), versionstamp: check.versionstamp });
    }
    return this;
  }

  set(key: Key, value: unknown, options?: SetOptions): AtomicBuilder {
    const data = encodeValue(value);
    assertValueSize(data.length);
    const ttlMs = options?.expireIn === undefined ? null : positiveMs(options.expireIn, 'expireIn');
    this.mutations.push({ type: 'set', key: encodeKey(key), value: data, ttlMs });
    return this;
  }

  delete(key: Key): AtomicBuilder {
    this.mutations.push({ type: 'delete', key: encodeKey(key) });
    return this;
  }

  sum(key: Key, operand: number | bigint): AtomicBuilder {
    this.mutations.push({ type: 'sum', key: encodeKey(key), operand: integerOperand(operand, 'sum') });
    return this;
  }

  min(key: Key, operand: number | bigint): AtomicBuilder {
    this.mutations.push({ type: 'min', key: encodeKey(key), operand: u64Operand(operand, 'min') });
    return this;
  }

  max(key: Key, operand: number | bigint): AtomicBuilder {
    this.mutations.push({ type: 'max', key: encodeKey(key), operand: u64Operand(operand, 'max') });
    return this;
  }

  async commit(): Promise<AtomicResult> {
    if (this.checks.length > LIMITS.maxChecks) throw new KvError('invalid_option', 'demasiados checks en una atómica');
    if (this.mutations.length > LIMITS.maxMutations) {
      throw new KvError('invalid_option', 'demasiadas mutaciones en una atómica');
    }
    const now = this.clock();
    const mutations: MutationSpec[] = this.mutations.map((m): MutationSpec => {
      if (m.type !== 'set') return m;
      return { type: 'set', key: m.key, value: m.value, expiresAt: m.ttlMs === null ? null : now + m.ttlMs };
    });
    const plan: AtomicPlan = { checks: [...this.checks], mutations };
    return this.driver.atomic(plan, now);
  }
}

function expiryFor(expireIn: number | undefined, now: number): number | null {
  return expireIn === undefined ? null : now + positiveMs(expireIn, 'expireIn');
}

function positiveMs(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new KvError('invalid_option', `${name} debe ser un número de milisegundos positivo`);
  }
  return Math.ceil(value);
}

function positiveInt(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new KvError('invalid_option', `${name} debe ser un entero positivo`);
  return value;
}

function boundedInt(value: number, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new KvError('invalid_option', `${name} debe estar entre ${min} y ${max}`);
  }
  return value;
}

function integerOperand(value: number | bigint, op: string): bigint {
  if (typeof value === 'bigint') return value;
  if (!Number.isSafeInteger(value)) throw new KvError('invalid_option', `${op}: el operando debe ser un entero seguro o bigint`);
  return BigInt(value);
}

function u64Operand(value: number | bigint, op: string): bigint {
  const operand = integerOperand(value, op);
  if (operand < 0n || operand >= 1n << 64n) throw new KvError('invalid_option', `${op}: el operando debe estar en [0, 2^64)`);
  return operand;
}

function assertValueSize(bytes: number): void {
  if (bytes > LIMITS.maxValueBytes) {
    throw new KvError('invalid_value', `el valor ocupa ${bytes} bytes; el máximo es ${LIMITS.maxValueBytes}`);
  }
}

function selectorRange(selector: ListSelector): KeyRange {
  if (selector.prefix !== undefined) return prefixRange(selector.prefix);
  if (selector.start === undefined || selector.end === undefined) {
    throw new KvError('invalid_option', 'el selector necesita prefix o start y end');
  }
  return { start: encodeKey(selector.start), end: encodeKey(selector.end) };
}

function inRange(position: Uint8Array, range: KeyRange): boolean {
  return compareBytes(position, range.start) >= 0 && compareBytes(position, range.end) < 0;
}

// Cursor opaco: base64url de JSON con versión, sentido y última clave emitida.
export function encodeCursor(lastKey: Uint8Array, reverse: boolean): string {
  const json = JSON.stringify({ v: CURSOR_VERSION, r: reverse ? 1 : 0, k: toBase64Url(lastKey) });
  return toBase64Url(encodeText(json, 'invalid_cursor'));
}

export function decodeCursor(cursor: string, reverse: boolean): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeText(fromBase64Url(cursor), 'invalid_cursor'));
  } catch (cause) {
    throw new KvError('invalid_cursor', 'cursor malformado', { cause });
  }
  if (typeof parsed !== 'object' || parsed === null) throw new KvError('invalid_cursor', 'cursor malformado');
  const record = parsed as Record<string, unknown>;
  if (record['v'] !== CURSOR_VERSION || record['r'] !== (reverse ? 1 : 0) || typeof record['k'] !== 'string') {
    throw new KvError('invalid_cursor', 'cursor incompatible con el selector u orden');
  }
  return fromBase64Url(record['k']);
}
