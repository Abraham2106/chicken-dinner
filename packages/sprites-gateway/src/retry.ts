// Backoff exponencial con jitter y espera interrumpible. Se reintentan solo
// fallos pasajeros (429/5xx, red, timeout); cada espera respeta AbortSignal.
// La política es inyectable para que los tests no duerman de verdad.

import { GatewayError } from './errors.ts';

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly factor: number;
  readonly jitter: boolean;
  readonly respectRetryAfter: boolean;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 4,
  baseDelayMs: 200,
  maxDelayMs: 5_000,
  factor: 2,
  jitter: true,
  respectRetryAfter: true,
};

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface RetryEnv {
  readonly sleep: SleepFn;
  readonly random: () => number;
}

export const defaultRetryEnv: RetryEnv = {
  sleep: sleep,
  random: Math.random,
};

export function mergeRetryPolicy(partial: Partial<RetryPolicy> = {}): RetryPolicy {
  const merged: RetryPolicy = { ...DEFAULT_RETRY_POLICY, ...partial };
  if (!Number.isInteger(merged.maxAttempts) || merged.maxAttempts < 1 || merged.maxAttempts > 20) {
    throw new GatewayError('invalid', 'maxAttempts debe ser un entero entre 1 y 20');
  }
  if (!Number.isFinite(merged.baseDelayMs) || merged.baseDelayMs < 0) {
    throw new GatewayError('invalid', 'baseDelayMs debe ser >= 0');
  }
  if (!Number.isFinite(merged.maxDelayMs) || merged.maxDelayMs < merged.baseDelayMs) {
    throw new GatewayError('invalid', 'maxDelayMs debe ser >= baseDelayMs');
  }
  if (!Number.isFinite(merged.factor) || merged.factor < 1) {
    throw new GatewayError('invalid', 'factor debe ser >= 1');
  }
  return merged;
}

// `failedAttempt` es 1 para el primer fallo. Jitter entre el 50 % y el 100 %
// del retardo calculado, para evitar que varios Sprites sincronicen reintentos.
export function backoffDelay(failedAttempt: number, policy: RetryPolicy, env: RetryEnv): number {
  const exponential = policy.baseDelayMs * policy.factor ** Math.max(0, failedAttempt - 1);
  const capped = Math.min(policy.maxDelayMs, exponential);
  return policy.jitter ? capped * (0.5 + env.random() * 0.5) : capped;
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) throw new GatewayError('aborted', 'espera abortada');
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = (): void => {
      cleanup();
      reject(new GatewayError('aborted', 'espera abortada'));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
