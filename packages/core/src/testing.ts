// Utilidades de prueba del kernel. Exportado como "@chicken-dinner/core/testing".
// Nada de esto debe importarse desde código de producción.

import type { Clock } from './clock.ts';

export interface ManualClock extends Clock {
  advance(ms: number): void;
  set(ms: number): void;
}

/** Reloj controlable: el tiempo solo avanza con advance/set. */
export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('advance requiere ms finito no negativo');
      current += ms;
    },
    set(ms: number): void {
      if (!Number.isFinite(ms)) throw new RangeError('set requiere ms finito');
      current = ms;
    },
  };
}

/**
 * Espera falsa para retry y similares: no duerme, avanza el reloj manual y
 * registra cada retardo pedido.
 */
export function createFakeSleep(clock: ManualClock): {
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  calls: number[];
} {
  const calls: number[] = [];
  return {
    calls,
    sleep: (ms, signal) => {
      if (signal?.aborted) return Promise.reject(signal.reason);
      calls.push(ms);
      clock.advance(ms);
      return Promise.resolve();
    },
  };
}

/** Generador "aleatorio" determinista que recorre `values` en bucle (valores en [0, 1)). */
export function cyclingRandom(values: readonly number[]): () => number {
  if (values.length === 0) throw new RangeError('cyclingRandom requiere al menos un valor');
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
}
