// Cola construida sobre el propio KV con operaciones atómicas. Tres espacios de claves
// bajo el prefijo reservado "__kvq":
//   ["__kvq", "ready",    entregableEn, id]   pendiente de entregar
//   ["__kvq", "inflight", leaseHasta,   id]   reclamado por un worker
//   ["__kvq", "dead",     id]                 agotó sus intentos
// Reclamar es un atomic con check de versionstamp: dos workers nunca reciben el mismo
// mensaje a la vez. Si un worker muere, su lease vence y el mensaje vuelve a "ready".
// Garantía: entrega al menos una vez mientras el handler termine dentro del lease.

import { randomUUID } from 'node:crypto';
import { sleep } from './async.ts';
import { KvError } from './errors.ts';
import type {
  Entry,
  EnqueueOptions,
  Key,
  KvStore,
  QueueHandler,
  QueueListener,
  QueueOptions,
  Versionstamp,
} from './types.ts';

export const QUEUE_PREFIX = '__kvq';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_POLL_MS = 50;
const MAX_BACKOFF_MS = 60_000;

interface Message {
  readonly id: string;
  readonly attempts: number;
  readonly payload: unknown;
}

export interface QueueOps {
  enqueue(value: unknown, options: EnqueueOptions): Promise<string>;
  listen(handler: QueueHandler, options: QueueOptions): QueueListener;
}

export function createQueueOps(store: KvStore, clock: () => number): QueueOps {
  return {
    async enqueue(value: unknown, options: EnqueueOptions): Promise<string> {
      const delay = options.delay ?? 0;
      if (!Number.isFinite(delay) || delay < 0) throw new KvError('invalid_option', 'delay debe ser un número >= 0');
      const id = randomUUID();
      const message: Message = { id, attempts: 0, payload: value };
      await store.set([QUEUE_PREFIX, 'ready', Math.ceil(clock() + delay), id], message);
      return id;
    },

    listen(handler: QueueHandler, options: QueueOptions): QueueListener {
      return startListener(store, clock, handler, options);
    },
  };
}

function startListener(store: KvStore, clock: () => number, handler: QueueHandler, options: QueueOptions): QueueListener {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new KvError('invalid_option', 'maxAttempts debe ser un entero >= 1');
  }
  if (!(leaseMs > 0) || !(pollMs > 0)) throw new KvError('invalid_option', 'leaseMs y pollIntervalMs deben ser positivos');
  const backoff = options.backoff ?? defaultBackoff;
  const controller = new AbortController();
  const outer = options.signal;
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener('abort', () => controller.abort(), { once: true });

  // Reintenta un mensaje que falló: vuelve a "ready" con backoff o pasa a "dead".
  const retire = async (
    inflightKey: Key,
    versionstamp: Versionstamp,
    message: Message,
    reason: string,
  ): Promise<void> => {
    const attempts = message.attempts + 1;
    const next: Message = { id: message.id, attempts, payload: message.payload };
    const base = store.atomic().check({ key: inflightKey, versionstamp }).delete(inflightKey);
    if (attempts >= maxAttempts) {
      await base.set([QUEUE_PREFIX, 'dead', message.id], { ...next, reason }).commit();
    } else {
      const readyAt = Math.ceil(clock() + backoff(attempts));
      await base.set([QUEUE_PREFIX, 'ready', readyAt, message.id], next).commit();
    }
  };

  // Procesa como mucho un mensaje. Devuelve false si no había nada que hacer.
  const step = async (): Promise<boolean> => {
    const now = clock();
    const expired = await firstOf(store, [QUEUE_PREFIX, 'inflight'], [QUEUE_PREFIX, 'inflight', now + 1]);
    if (expired !== null) {
      const message = asMessage(expired.value);
      await retire(expired.key, expired.versionstamp, message, 'lease vencido');
      return true;
    }
    const ready = await firstOf(store, [QUEUE_PREFIX, 'ready'], [QUEUE_PREFIX, 'ready', now + 1]);
    if (ready === null) return false;

    const message = asMessage(ready.value);
    const inflightKey = [QUEUE_PREFIX, 'inflight', Math.ceil(now + leaseMs), message.id] as const;
    const claim = await store
      .atomic()
      .check({ key: ready.key, versionstamp: ready.versionstamp })
      .delete(ready.key)
      .set(inflightKey, message)
      .commit();
    if (!claim.ok) return true;

    try {
      await handler(message.payload, { id: message.id, attempt: message.attempts });
      await store.atomic().check({ key: inflightKey, versionstamp: claim.versionstamp }).delete(inflightKey).commit();
    } catch (error) {
      options.onError?.(error);
      await retire(inflightKey, claim.versionstamp, message, error instanceof Error ? error.message : String(error));
    }
    return true;
  };

  const loop = (async (): Promise<void> => {
    while (!controller.signal.aborted) {
      let worked = false;
      try {
        worked = await step();
      } catch (error) {
        options.onError?.(error);
        await sleep(pollMs * 10, controller.signal);
        continue;
      }
      if (!worked) await sleep(pollMs, controller.signal);
    }
  })();

  return {
    done: loop,
    async stop(): Promise<void> {
      controller.abort();
      await loop;
    },
  };
}

async function firstOf(
  store: KvStore,
  start: Key,
  end: Key,
): Promise<Entry | null> {
  for await (const entry of store.list({ start, end }, { limit: 1 })) return entry;
  return null;
}

function asMessage(value: unknown): Message {
  if (typeof value !== 'object' || value === null) throw new KvError('corrupt', 'mensaje de cola inválido');
  const record = value as Record<string, unknown>;
  if (typeof record['id'] !== 'string' || typeof record['attempts'] !== 'number') {
    throw new KvError('corrupt', 'mensaje de cola inválido');
  }
  return { id: record['id'], attempts: record['attempts'], payload: record['payload'] };
}

function defaultBackoff(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, 250 * 2 ** (failures - 1));
}
