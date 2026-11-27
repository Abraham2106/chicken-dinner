// Reintentos con backoff exponencial y jitter. Por defecto reintenta cualquier error
// que no sea un CdError con retryable=false. Respeta AbortSignal y un presupuesto
// de tiempo total medido con el Clock inyectado.

import { systemClock, type Clock } from './clock.ts';
import { CdError, isCdError } from './errors.ts';
import { sleep as defaultSleep } from './cancel.ts';

export type Jitter = 'full' | 'none';

export interface RetryOptions {
  /** Intentos totales, incluido el primero. Por defecto 3. */
  readonly maxAttempts?: number;
  /** Espera antes del primer reintento. Por defecto 100 ms. */
  readonly baseDelayMs?: number;
  /** Tope de cada espera. Por defecto 10 000 ms. */
  readonly maxDelayMs?: number;
  /** Multiplicador entre esperas. Por defecto 2. */
  readonly factor?: number;
  /** "full": espera uniforme en [0, cota]. "none": espera igual a la cota. Por defecto "full". */
  readonly jitter?: Jitter;
  /** Presupuesto total: si la siguiente espera lo superaría, se lanza el último error. */
  readonly maxElapsedMs?: number;
  /** Decide si un error se reintenta. Por defecto: no reintentar CdError con retryable=false. */
  readonly retryIf?: (error: unknown, attempt: number) => boolean;
  readonly onRetry?: (info: { readonly error: unknown; readonly attempt: number; readonly delayMs: number }) => void;
  readonly signal?: AbortSignal;
  readonly clock?: Clock;
  /** Espera inyectable (tests). Debe respetar el signal. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Fuente de aleatoriedad en [0, 1). Inyectable para tests. */
  readonly random?: () => number;
}

export interface BackoffOptions {
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly factor: number;
  readonly jitter: Jitter;
  readonly random: () => number;
}

/**
 * Espera antes del reintento número `retry` (1 = primer reintento).
 * Cota = min(maxDelayMs, baseDelayMs * factor^(retry-1)); con jitter "full" se elige uniforme en [0, cota].
 */
export function backoffDelay(retry: number, options: BackoffOptions): number {
  if (!Number.isInteger(retry) || retry < 1) {
    throw new CdError('invalid_argument', 'retry debe ser un entero >= 1', { details: { retry } });
  }
  const ceiling = Math.min(options.maxDelayMs, options.baseDelayMs * options.factor ** (retry - 1));
  if (options.jitter === 'none') return Math.round(ceiling);
  return Math.round(ceiling * options.random());
}

function assertOptions(options: RetryOptions): void {
  const { maxAttempts = 3, baseDelayMs = 100, maxDelayMs = 10_000, factor = 2 } = options;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new CdError('invalid_argument', 'maxAttempts debe ser un entero >= 1', { details: { maxAttempts } });
  }
  for (const [name, value] of [
    ['baseDelayMs', baseDelayMs],
    ['maxDelayMs', maxDelayMs],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new CdError('invalid_argument', `${name} debe ser finito y no negativo`, { details: { [name]: value } });
    }
  }
  if (!Number.isFinite(factor) || factor < 1) {
    throw new CdError('invalid_argument', 'factor debe ser >= 1', { details: { factor } });
  }
}

/**
 * Ejecuta `task` hasta que tenga éxito, se agoten los intentos, el error no sea
 * reintentable o se aborte. Al agotarse, lanza el último error original.
 */
export async function retry<T>(
  task: (attempt: number, signal: AbortSignal | undefined) => PromiseLike<T> | T,
  options: RetryOptions = {},
): Promise<T> {
  assertOptions(options);
  const maxAttempts = options.maxAttempts ?? 3;
  const clock = options.clock ?? systemClock;
  const wait = options.sleep ?? defaultSleep;
  const signal = options.signal;
  const retryIf = options.retryIf ?? defaultRetryIf;
  const backoff: BackoffOptions = {
    baseDelayMs: options.baseDelayMs ?? 100,
    maxDelayMs: options.maxDelayMs ?? 10_000,
    factor: options.factor ?? 2,
    jitter: options.jitter ?? 'full',
    random: options.random ?? Math.random,
  };
  const startedAt = clock.now();

  for (let attempt = 1; ; attempt += 1) {
    if (signal?.aborted) throw abortedError(signal);
    try {
      return await task(attempt, signal);
    } catch (error) {
      if (signal?.aborted) throw abortedError(signal);
      if (attempt >= maxAttempts || !retryIf(error, attempt)) throw error;

      const delayMs = backoffDelay(attempt, backoff);
      if (options.maxElapsedMs !== undefined && clock.now() - startedAt + delayMs > options.maxElapsedMs) {
        throw error;
      }
      options.onRetry?.({ error, attempt, delayMs });
      await wait(delayMs, signal);
    }
  }
}

function defaultRetryIf(error: unknown): boolean {
  return !isCdError(error) || error.retryable;
}

function abortedError(signal: AbortSignal): CdError {
  const reason: unknown = signal.reason;
  if (isCdError(reason)) return reason;
  return new CdError('cancelled', 'Reintentos cancelados', { cause: reason });
}
