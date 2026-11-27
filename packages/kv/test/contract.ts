// Suite de contrato del KV. Todo adapter debe pasarla tal cual: describe el comportamiento
// observable de KvStore (valores, expiraciones, listas con cursores, atómicas, watch,
// colas y errores). Cada escenario recibe un almacén nuevo.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { KvError } from '../src/errors.ts';
import type { Key, KeyPart, KvStore, WatchEvent } from '../src/types.ts';

export interface ContractHarness {
  readonly store: KvStore;
  // Avanza el reloj del adapter (TTL y colas). El reloj es manual en los harness de prueba.
  advance(ms: number): void;
  cleanup(): Promise<void>;
}

export type ContractFactory = () => Promise<ContractHarness>;

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error('waitFor: tiempo agotado');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function key(...parts: KeyPart[]): Key {
  return parts;
}

async function expectError(promise: () => Promise<unknown> | unknown, code: string): Promise<void> {
  try {
    await promise();
  } catch (error) {
    assert.ok(error instanceof KvError, `se esperaba KvError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

export function runContract(adapter: string, factory: ContractFactory): void {
  describe(`contrato KV (${adapter})`, () => {
    const scenario = (name: string, body: (h: ContractHarness) => Promise<void>): void => {
      it(name, async () => {
        const harness = await factory();
        try {
          await body(harness);
        } finally {
          await harness.cleanup();
        }
      });
    };

    describe('get, set y delete', () => {
      scenario('conserva el valor de cada tipo soportado', async ({ store }) => {
        const values: unknown[] = [
          null,
          true,
          0,
          -1.5,
          'texto con ñ y \u0000 nulo',
          2n ** 80n,
          -(2n ** 70n),
          new Uint8Array([0, 1, 255]),
          new Date(1234),
          [1, 'a', [null]],
          { a: 1, nested: { b: [true] }, __proto__x: 'x' },
          new Map<string, number>([['k', 1]]),
          new Set([1, 2]),
          undefined,
        ];
        for (const [i, value] of values.entries()) {
          await store.set(['types', i], value);
          const entry = await store.get(['types', i]);
          assert.deepEqual(entry?.value, value);
        }
      });

      scenario('get devuelve null si la clave no existe y getMany conserva el orden', async ({ store }) => {
        await store.set(['g', 'b'], 2);
        await store.set(['g', 'a'], 1);
        assert.equal(await store.get(['g', 'missing']), null);
        const rows = await store.getMany([key('g', 'a'), key('g', 'zzz'), key('g', 'b')]);
        assert.deepEqual(
          rows.map((row) => row?.value ?? null),
          [1, null, 2],
        );
      });

      scenario('set sobrescribe y los versionstamps son monotónicos de 20 hex', async ({ store }) => {
        const first = await store.set(['v'], 'one');
        const second = await store.set(['v'], 'two');
        assert.match(first, /^[0-9a-f]{20}$/);
        assert.ok(second > first, 'el versionstamp debe crecer');
        const entry = await store.get(['v']);
        assert.equal(entry?.value, 'two');
        assert.equal(entry?.versionstamp, second);
      });

      scenario('delete borra la clave y borrar una ausente no falla', async ({ store }) => {
        await store.set(['d'], 1);
        await store.delete(['d']);
        assert.equal(await store.get(['d']), null);
        await store.delete(['never-existed']);
      });

      scenario('las claves con tipos mixtos se decodifican igual que se escribieron', async ({ store }) => {
        const k = key('s', 42, -7, 2n ** 70n, true, false, 1.25, new Uint8Array([9, 0, 8]));
        await store.set(k, 'x');
        const [entry] = await collect(store.list({ prefix: key('s') }));
        assert.ok(entry);
        assert.equal(entry.key.length, k.length);
        assert.equal(entry.key[1], 42);
        assert.equal(entry.key[2], -7);
        assert.equal(entry.key[3], 2n ** 70n);
        assert.equal(entry.key[4], true);
        assert.equal(entry.key[5], false);
        assert.equal(entry.key[6], 1.25);
        assert.deepEqual(entry.key[7], new Uint8Array([9, 0, 8]));
      });
    });

    describe('expiración (TTL)', () => {
      scenario('expireIn oculta la entrada tras el plazo en get, getMany y list', async ({ store, advance }) => {
        await store.set(['ttl', 1], 'short', { expireIn: 1000 });
        await store.set(['ttl', 2], 'forever');
        assert.equal((await store.get(['ttl', 1]))?.value, 'short');
        advance(999);
        assert.equal((await store.get(['ttl', 1]))?.value, 'short');
        advance(1);
        assert.equal(await store.get(['ttl', 1]), null);
        const rows = await store.getMany([key('ttl', 1), key('ttl', 2)]);
        assert.equal(rows[0], null);
        assert.equal(rows[1]?.value, 'forever');
        const listed = await collect(store.list({ prefix: key('ttl') }));
        assert.deepEqual(
          listed.map((e) => e.value),
          ['forever'],
        );
      });

      scenario('una entrada sin expireIn persiste', async ({ store, advance }) => {
        await store.set(['p'], 1);
        advance(1e12);
        assert.equal((await store.get(['p']))?.value, 1);
      });

      scenario('expireIn debe ser un número de milisegundos positivo', async ({ store }) => {
        for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
          await expectError(() => store.set(['bad'], 1, { expireIn: bad }), 'invalid_option');
        }
      });

      scenario('una atómica con expireIn expira igual que set', async ({ store, advance }) => {
        const result = await store.atomic().set(['ta'], 'v', { expireIn: 500 }).commit();
        assert.equal(result.ok, true);
        advance(500);
        assert.equal(await store.get(['ta']), null);
      });
    });

    describe('list', () => {
      scenario('prefix devuelve solo la tupla y sus hijos, en orden', async ({ store }) => {
        for (const k of [key('a'), key('a', 2), key('a', 1), key('ab'), key('b'), key('a', 'x')]) {
          await store.set(k, 1);
        }
        const keys = (await collect(store.list({ prefix: key('a') }))).map((e) => e.key);
        // Orden por tipo: los strings van antes que los números dentro de la tupla.
        assert.deepEqual(keys, [key('a'), key('a', 'x'), key('a', 1), key('a', 2)]);
      });

      scenario('start y end forman un rango semiabierto', async ({ store }) => {
        for (let i = 1; i <= 5; i++) await store.set(['r', i], i);
        const values = await collect(store.list({ start: key('r', 1), end: key('r', 4) }));
        assert.deepEqual(
          values.map((e) => e.value),
          [1, 2, 3],
        );
      });

      scenario('reverse invierte el orden y respeta limit', async ({ store }) => {
        for (let i = 1; i <= 6; i++) await store.set(['rv', i], i);
        const values = await collect(store.list({ prefix: key('rv') }, { reverse: true, limit: 3 }));
        assert.deepEqual(
          values.map((e) => e.value),
          [6, 5, 4],
        );
      });

      scenario('batchSize pequeño recorre todo sin perder ni repetir entradas', async ({ store }) => {
        for (let i = 0; i < 25; i++) await store.set(['many', i], i);
        const values = await collect(store.list({ prefix: key('many') }, { batchSize: 4 }));
        assert.deepEqual(
          values.map((e) => e.value),
          Array.from({ length: 25 }, (_, i) => i),
        );
        const reversed = await collect(store.list({ prefix: key('many') }, { batchSize: 3, reverse: true }));
        assert.equal(reversed.length, 25);
        assert.equal(reversed[0]?.value, 24);
      });

      scenario('el cursor reanuda la lista exactamente después del último elemento', async ({ store }) => {
        for (let i = 0; i < 10; i++) await store.set(['cur', i], i);
        const first = store.list({ prefix: key('cur') }, { limit: 4, batchSize: 2 });
        const head = await collect(first);
        assert.deepEqual(
          head.map((e) => e.value),
          [0, 1, 2, 3],
        );
        assert.equal(typeof first.cursor, 'string');
        const tail = await collect(store.list({ prefix: key('cur') }, { cursor: first.cursor ?? undefined }));
        assert.deepEqual(
          tail.map((e) => e.value),
          [4, 5, 6, 7, 8, 9],
        );
      });

      scenario('el cursor es null cuando la lista se agota', async ({ store }) => {
        await store.set(['end', 1], 1);
        const listing = store.list({ prefix: key('end') });
        await collect(listing);
        assert.equal(listing.cursor, null);
      });

      scenario('un cursor de orden inverso se reanuda en sentido inverso', async ({ store }) => {
        for (let i = 0; i < 8; i++) await store.set(['rc', i], i);
        const listing = store.list({ prefix: key('rc') }, { reverse: true, limit: 3 });
        await collect(listing);
        const rest = await collect(store.list({ prefix: key('rc') }, { reverse: true, cursor: listing.cursor ?? undefined }));
        assert.deepEqual(
          rest.map((e) => e.value),
          [4, 3, 2, 1, 0],
        );
      });

      scenario('cursores inválidos, de otro orden o fuera del selector lanzan invalid_cursor', async ({ store }) => {
        for (let i = 0; i < 6; i++) await store.set(['c', i], i);
        const listing = store.list({ prefix: key('c') }, { limit: 2 });
        await collect(listing);
        const cursor = listing.cursor ?? '';
        await expectError(() => collect(store.list({ prefix: key('c') }, { cursor: 'no es un cursor!!' })), 'invalid_cursor');
        await expectError(() => collect(store.list({ prefix: key('c') }, { cursor: 'eyJ2IjoxfQ' })), 'invalid_cursor');
        await expectError(() => collect(store.list({ prefix: key('c') }, { reverse: true, cursor })), 'invalid_cursor');
        await expectError(() => collect(store.list({ prefix: key('other') }, { cursor })), 'invalid_cursor');
      });

      scenario('las entradas expiradas no aparecen en la lista ni cuentan para limit', async ({ store, advance }) => {
        await store.set(['x', 1], 1, { expireIn: 10 });
        await store.set(['x', 2], 2);
        await store.set(['x', 3], 3, { expireIn: 10 });
        await store.set(['x', 4], 4);
        advance(10);
        const values = await collect(store.list({ prefix: key('x') }, { limit: 2 }));
        assert.deepEqual(
          values.map((e) => e.value),
          [2, 4],
        );
      });

      scenario('el orden de los enteros coincide con el orden numérico', async ({ store }) => {
        const numbers = [-70000, -256, -255, -1, 0, 1, 255, 256, 70000, Number.MAX_SAFE_INTEGER];
        for (const n of [...numbers].reverse()) await store.set(['n', n], n);
        const listed = await collect(store.list({ prefix: key('n') }));
        assert.deepEqual(
          listed.map((e) => e.value),
          numbers,
        );
      });

      scenario('el orden de los bigint grandes y negativos es numérico', async ({ store }) => {
        const values = [-(2n ** 90n), -(2n ** 64n), -2n, 0n, 2n ** 64n, 2n ** 100n];
        for (const v of values) await store.set(['big', v], String(v));
        const listed = await collect(store.list({ prefix: key('big') }));
        assert.deepEqual(
          listed.map((e) => e.key[1]),
          values.map((v) => (v >= -(2n ** 53n) && v <= 2n ** 53n ? Number(v) : v)),
        );
      });

      scenario('los dobles se ordenan con el signo correcto', async ({ store }) => {
        const values = [-1e300, -2.5, -0.1, 0, 0.5, 3.25, 1e300];
        for (const v of [...values].reverse()) await store.set(['d', v], v);
        const listed = await collect(store.list({ prefix: key('d') }));
        assert.deepEqual(
          listed.map((e) => e.value),
          values,
        );
      });

      scenario('los NUL dentro de strings no rompen el orden ni los prefijos', async ({ store }) => {
        for (const s of ['ab', 'a\u0000b', 'a', 'a\u0000']) await store.set(['s', s], s);
        const listed = await collect(store.list({ prefix: key('s') }));
        assert.deepEqual(
          listed.map((e) => e.key[1]),
          ['a', 'a\u0000', 'a\u0000b', 'ab'],
        );
        const onlyA = await collect(store.list({ prefix: key('s', 'a') }));
        assert.deepEqual(
          onlyA.map((e) => e.key[1]),
          ['a'],
        );
      });
    });

    describe('operaciones atómicas', () => {
      scenario('set y delete juntos se aplican y devuelven el versionstamp', async ({ store }) => {
        await store.set(['gone'], 'x');
        const result = await store.atomic().set(['kept'], 'y').delete(['gone']).commit();
        assert.equal(result.ok, true);
        if (!result.ok) return;
        const kept = await store.get(['kept']);
        assert.equal(kept?.versionstamp, result.versionstamp);
        assert.equal(await store.get(['gone']), null);
      });

      scenario('un check fallido no aplica ninguna escritura', async ({ store }) => {
        const vs = await store.set(['a'], 1);
        const result = await store.atomic()
          .check({ key: ['a'], versionstamp: vs })
          .check({ key: ['b'], versionstamp: '00000000000000000001' })
          .set(['a'], 2)
          .set(['c'], 3)
          .commit();
        assert.deepEqual(result, { ok: false, versionstamp: null, failedCheck: 1 });
        assert.equal((await store.get(['a']))?.value, 1);
        assert.equal(await store.get(['c']), null);
      });

      scenario('check con versionstamp null exige que la clave no exista', async ({ store }) => {
        const created = await store.atomic().check({ key: ['new'], versionstamp: null }).set(['new'], 1).commit();
        assert.equal(created.ok, true);
        const again = await store.atomic().check({ key: ['new'], versionstamp: null }).set(['new'], 2).commit();
        assert.equal(again.ok, false);
        assert.equal((await store.get(['new']))?.value, 1);
      });

      scenario('un check con versionstamp obsoleto falla tras una escritura', async ({ store }) => {
        const stale = await store.set(['s'], 1);
        await store.set(['s'], 2);
        const result = await store.atomic().check({ key: ['s'], versionstamp: stale }).set(['s'], 3).commit();
        assert.equal(result.ok, false);
        assert.equal((await store.get(['s']))?.value, 2);
      });

      scenario('un check sobre una clave expirada se evalúa como ausente', async ({ store, advance }) => {
        const vs = await store.set(['exp'], 1, { expireIn: 5 });
        advance(5);
        const result = await store.atomic().check({ key: ['exp'], versionstamp: null }).set(['exp'], 2).commit();
        assert.equal(result.ok, true);
        assert.notEqual(result.ok && result.versionstamp, vs);
      });

      scenario('sum parte de cero, acumula y admite operandos negativos', async ({ store }) => {
        const k = ['counter'];
        assert.equal((await store.atomic().sum(k, 5).commit()).ok, true);
        assert.equal((await store.atomic().sum(k, 10n).commit()).ok, true);
        assert.equal((await store.atomic().sum(k, -4).commit()).ok, true);
        assert.equal((await store.get(k))?.value, 11n);
      });

      scenario('sum envuelve módulo 2^64', async ({ store }) => {
        const k = ['wrap'];
        await store.atomic().sum(k, 2n ** 64n - 1n).commit();
        await store.atomic().sum(k, 2).commit();
        assert.equal((await store.get(k))?.value, 1n);
      });

      scenario('min y max conservan el extremo y crean la clave si no existe', async ({ store }) => {
        await store.atomic().min(['mn'], 7).commit();
        await store.atomic().min(['mn'], 9).commit();
        await store.atomic().min(['mn'], 3).commit();
        assert.equal((await store.get(['mn']))?.value, 3n);
        await store.atomic().max(['mx'], 7).commit();
        await store.atomic().max(['mx'], 2).commit();
        await store.atomic().max(['mx'], 11).commit();
        assert.equal((await store.get(['mx']))?.value, 11n);
      });

      scenario('sum, min y max sobre un valor que no es u64 lanzan invalid_value y no escriben', async ({ store }) => {
        await store.set(['text'], 'hola');
        await expectError(() => store.atomic().sum(['text'], 1).set(['other'], 1).commit(), 'invalid_value');
        assert.equal(await store.get(['other']), null);
        assert.equal((await store.get(['text']))?.value, 'hola');
      });

      scenario('los operandos fuera de rango se rechazan con invalid_option', async ({ store }) => {
        await expectError(() => store.atomic().min(['k'], -1), 'invalid_option');
        await expectError(() => store.atomic().max(['k'], 2n ** 64n), 'invalid_option');
        await expectError(() => store.atomic().sum(['k'], 1.5), 'invalid_option');
      });

      scenario('varios sum sobre la misma clave dentro de una atómica se componen en orden', async ({ store }) => {
        await store.atomic().sum(['multi'], 2).sum(['multi'], 3).max(['multi'], 4).commit();
        assert.equal((await store.get(['multi']))?.value, 5n);
      });

      scenario('las atómicas concurrentes con sum no pierden incrementos', async ({ store }) => {
        const jobs = Array.from({ length: 40 }, () => store.atomic().sum(['race'], 1).commit());
        const results = await Promise.all(jobs);
        assert.ok(results.every((r) => r.ok));
        assert.equal((await store.get(['race']))?.value, 40n);
      });

      scenario('control optimista: incrementos con check y reintento no se pierden', async ({ store }) => {
        await store.set(['opt'], 0);
        const increment = async (): Promise<void> => {
          for (;;) {
            const current = await store.get<number>(['opt']);
            const next = (current?.value ?? 0) + 1;
            const result = await store
              .atomic()
              .check({ key: ['opt'], versionstamp: current?.versionstamp ?? null })
              .set(['opt'], next)
              .commit();
            if (result.ok) return;
          }
        };
        await Promise.all(Array.from({ length: 20 }, () => increment()));
        assert.equal((await store.get<number>(['opt']))?.value, 20);
      });
    });

    describe('watch', () => {
      scenario('emite estado inicial, cambios y borrados solo de las claves observadas', async ({ store }) => {
        const events: WatchEvent[] = [];
        const controller = new AbortController();
        const consumer = (async () => {
          for await (const event of store.watch([key('w', 1), key('w', 2)], {
            signal: controller.signal,
            initial: true,
            pollIntervalMs: 5,
          })) {
            events.push(event);
          }
        })();
        await waitFor(() => events.length === 2);
        assert.deepEqual(
          events.map((e) => e.entry),
          [null, null],
        );
        await store.set(['w', 1], 'hello');
        await store.set(['unobserved'], 'noise');
        await waitFor(() => events.length === 3);
        assert.equal(events[2]?.entry?.value, 'hello');
        await store.delete(['w', 1]);
        await waitFor(() => events.length === 4);
        assert.equal(events[3]?.entry, null);
        controller.abort();
        await consumer;
      });

      scenario('sin initial no emite el estado previo y abort termina el iterador', async ({ store }) => {
        await store.set(['pre', 1], 'before');
        const controller = new AbortController();
        const events: WatchEvent[] = [];
        const consumer = (async () => {
          for await (const event of store.watch([key('pre', 1)], { signal: controller.signal, pollIntervalMs: 5 })) {
            events.push(event);
          }
        })();
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(events.length, 0);
        await store.set(['pre', 1], 'after');
        await waitFor(() => events.length === 1);
        controller.abort();
        await consumer;
        assert.equal(events[0]?.entry?.value, 'after');
      });
    });

    describe('colas', () => {
      scenario('enqueue entrega el valor con attempt 0 y devuelve un id', async ({ store }) => {
        const id = await store.enqueue({ job: 'send', n: 1 });
        assert.equal(typeof id, 'string');
        const seen: unknown[] = [];
        const listener = store.listenQueue(
          (value, context) => {
            seen.push({ value, id: context.id, attempt: context.attempt });
          },
          { pollIntervalMs: 5 },
        );
        await waitFor(() => seen.length === 1);
        await listener.stop();
        assert.deepEqual(seen, [{ value: { job: 'send', n: 1 }, id, attempt: 0 }]);
        assert.deepEqual(await collect(store.list({ prefix: ['__kvq'] })), []);
      });

      scenario('delay retrasa la entrega hasta que el reloj lo alcanza', async ({ store, advance }) => {
        await store.enqueue('later', { delay: 1000 });
        const seen: unknown[] = [];
        const listener = store.listenQueue((value) => {
          seen.push(value);
        }, { pollIntervalMs: 5 });
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.deepEqual(seen, []);
        advance(1000);
        await waitFor(() => seen.length === 1);
        await listener.stop();
        assert.deepEqual(seen, ['later']);
      });

      scenario('un fallo se reintenta con backoff y el contexto cuenta los intentos', async ({ store }) => {
        await store.enqueue('flaky');
        const attempts: number[] = [];
        const listener = store.listenQueue(
          (_value, context) => {
            attempts.push(context.attempt);
            if (context.attempt < 2) throw new Error('fallo transitorio');
          },
          { backoff: () => 0, pollIntervalMs: 5, onError: () => undefined },
        );
        await waitFor(() => attempts.length === 3);
        await listener.stop();
        assert.deepEqual(attempts, [0, 1, 2]);
        assert.deepEqual(await collect(store.list({ prefix: ['__kvq'] })), []);
      });

      scenario('tras maxAttempts el mensaje pasa a la cola de muertos', async ({ store }) => {
        await store.enqueue({ poison: true });
        let calls = 0;
        const listener = store.listenQueue(
          () => {
            calls++;
            throw new Error('siempre falla');
          },
          { maxAttempts: 2, backoff: () => 0, pollIntervalMs: 5, onError: () => undefined },
        );
        await waitFor(async () => (await collect(store.list({ prefix: ['__kvq', 'dead'] }))).length === 1);
        await listener.stop();
        assert.equal(calls, 2);
        const [dead] = await collect(store.list<{ reason: string }>({ prefix: ['__kvq', 'dead'] }));
        assert.equal(dead?.value.reason, 'siempre falla');
      });

      scenario('un lease vencido vuelve a entregarse tras la caída del worker', async ({ store }) => {
        await store.set(['__kvq', 'inflight', 1, 'orphan-id'], { id: 'orphan-id', attempts: 0, payload: 'orphan' });
        const seen: Array<{ value: unknown; attempt: number }> = [];
        const listener = store.listenQueue(
          (value, context) => {
            seen.push({ value, attempt: context.attempt });
          },
          { backoff: () => 0, pollIntervalMs: 5 },
        );
        await waitFor(() => seen.length === 1);
        await listener.stop();
        assert.deepEqual(seen, [{ value: 'orphan', attempt: 1 }]);
      });

      scenario('dos listeners entregan cada mensaje exactamente una vez', async ({ store }) => {
        const total = 30;
        for (let i = 0; i < total; i++) await store.enqueue(i);
        const seen: number[] = [];
        const handler = (value: unknown): void => {
          seen.push(value as number);
        };
        const a = store.listenQueue(handler, { pollIntervalMs: 2 });
        const b = store.listenQueue(handler, { pollIntervalMs: 2 });
        await waitFor(() => seen.length === total);
        await a.stop();
        await b.stop();
        assert.equal(new Set(seen).size, total);
      });

      scenario('stop espera a que termine el listener', async ({ store }) => {
        const listener = store.listenQueue(() => undefined, { pollIntervalMs: 5 });
        await listener.stop();
        await listener.done;
      });

      scenario('una señal abortada detiene el listener', async ({ store }) => {
        const controller = new AbortController();
        const listener = store.listenQueue(() => undefined, { pollIntervalMs: 5, signal: controller.signal });
        controller.abort();
        await listener.done;
      });
    });

    describe('errores tipados', () => {
      scenario('claves inválidas lanzan invalid_key', async ({ store }) => {
        await expectError(() => store.set([Number.NaN], 1), 'invalid_key');
        await expectError(() => store.set([{} as KeyPart], 1), 'invalid_key');
        await expectError(() => store.get([new Uint8Array(3000)]), 'invalid_key');
        await expectError(() => store.set(['lone \uD800'], 1), 'invalid_key');
      });

      scenario('valores no serializables o demasiado grandes lanzan invalid_value', async ({ store }) => {
        await expectError(() => store.set(['f'], () => 1), 'invalid_value');
        await expectError(() => store.set(['sym'], Symbol('x')), 'invalid_value');
        await expectError(() => store.set(['cls'], new (class Foo {})()), 'invalid_value');
        const cycle: Record<string, unknown> = {};
        cycle['self'] = cycle;
        await expectError(() => store.set(['cycle'], cycle), 'invalid_value');
        await expectError(() => store.set(['big'], new Uint8Array(1024 * 1024 + 1)), 'invalid_value');
      });

      scenario('límites de lote y de list con opciones inválidas lanzan invalid_option', async ({ store }) => {
        await expectError(() => collect(store.list({ prefix: ['x'] }, { limit: 0 })), 'invalid_option');
        await expectError(() => collect(store.list({ prefix: ['x'] }, { batchSize: 5000 })), 'invalid_option');
        await expectError(() => collect(store.list({ start: ['a'] } as never)), 'invalid_option');
      });

      scenario('un atómico con demasiados checks lanza invalid_option', async ({ store }) => {
        const builder = store.atomic();
        for (let i = 0; i < 129; i++) builder.check({ key: ['c', i], versionstamp: null });
        await expectError(() => builder.commit(), 'invalid_option');
      });
    });
  });
}
