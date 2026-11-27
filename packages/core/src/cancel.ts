// Cancelación y plazos sobre AbortSignal. Los errores son CdError:
// "cancelled" cuando alguien aborta, "timeout" cuando vence un plazo.

import { systemClock, type Clock } from './clock.ts';
import { CdError, isCdError } from './errors.ts';

function assertDelay(ms: number): void {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    throw new CdError('invalid_argument', 'El retardo debe ser un número finito no negativo', {
      details: { ms },
    });
  }
}

/** Error correspondiente a un signal abortado. Si el motivo ya es un CdError (timeout), se devuelve tal cual. */
export function abortErrorFrom(signal: AbortSignal): CdError {
  const reason: unknown = signal.reason;
  if (isCdError(reason)) return reason;
  return new CdError('cancelled', 'Operación cancelada', { cause: reason });
}

/**
 * Espera `ms` milisegundos. Rechaza con "invalid_argument" si `ms` no es válido
 * y con "cancelled" si el signal se aborta antes de que venza.
 */
export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  assertDelay(ms);
  if (!signal) return new Promise<void>((resolve) => setTimeout(resolve, ms));
  if (signal.aborted) throw abortErrorFrom(signal);
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortErrorFrom(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Hace que una promesa sea abortable: si el signal se aborta antes de que
 * resuelva, rechaza de inmediato. La operación subyacente no se cancela aquí;
 * para cancelarla de verdad, pásale el signal al propio trabajo.
 */
export function abortable<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    Promise.resolve(promise).then(undefined, () => undefined);
    return Promise.reject(abortErrorFrom(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortErrorFrom(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export interface TimeoutOptions {
  /** Signal externo: si se aborta, el trabajo también se aborta. */
  readonly signal?: AbortSignal;
}

/**
 * Ejecuta `work` con un signal que se aborta al vencer `ms` (CdError "timeout")
 * o al abortar `options.signal`. El resultado rechaza en cuanto ocurre cualquiera
 * de los dos, aunque `work` no coopere con el signal.
 */
export async function withTimeout<T>(
  ms: number,
  work: (signal: AbortSignal) => PromiseLike<T> | T,
  options: TimeoutOptions = {},
): Promise<T> {
  assertDelay(ms);
  const controller = new AbortController();
  const external = options.signal;
  const forward = (): void => controller.abort(external?.reason);
  if (external?.aborted) forward();
  else external?.addEventListener('abort', forward, { once: true });

  const timer = setTimeout(() => {
    controller.abort(new CdError('timeout', `Tiempo agotado tras ${ms} ms`, { details: { timeoutMs: ms } }));
  }, ms);

  try {
    return await abortable(
      Promise.resolve().then(() => work(controller.signal)),
      controller.signal,
    );
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', forward);
  }
}

export interface Deadline {
  /** Instante absoluto (ms de época) en el que vence. */
  readonly at: number;
  remaining(): number;
  expired(): boolean;
  /** Lanza "timeout" si el plazo ya venció. */
  assertActive(): void;
}

/** Plazo absoluto calculado sobre el reloj inyectado (útil en tests y en retry). */
export function createDeadline(ms: number, clock: Clock = systemClock): Deadline {
  assertDelay(ms);
  const at = clock.now() + ms;
  return {
    at,
    remaining: () => Math.max(0, at - clock.now()),
    expired: () => clock.now() >= at,
    assertActive: () => {
      if (clock.now() >= at) {
        throw new CdError('timeout', 'Plazo vencido', { details: { deadline: at } });
      }
    },
  };
}
