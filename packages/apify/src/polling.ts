// Bucle de polling compartido por el cliente HTTP y el fake de testing.
// Un estado terminal (incluso FAILED, TIMED-OUT o ABORTED) se DEVUELVE: es el
// resultado de la corrida, no un error de API. Solo el vencimiento del timeout,
// la abortación o un error de API se lanzan.
// Referencia del parámetro waitForFinish (0..60 s): https://docs.apify.com/api/v2/actor-run-get

import { ApifyError } from './errors.ts';
import { isTerminalStatus, type ActorRun } from './types.ts';

export interface PollDeps {
  readonly now: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly pollIntervalMs: number;
  readonly timeoutMs: number;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject): void => {
    if (signal?.aborted) {
      reject(new ApifyError('aborted', 'espera abortada'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new ApifyError('aborted', 'espera abortada'));
    };
    const timer = setTimeout((): void => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function validatePollDeps(deps: PollDeps): void {
  if (!Number.isFinite(deps.pollIntervalMs) || deps.pollIntervalMs < 0) {
    throw new ApifyError('invalid_option', 'pollIntervalMs debe ser >= 0');
  }
  if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs < 0) {
    throw new ApifyError('invalid_option', 'timeoutMs debe ser >= 0');
  }
}

export async function waitForTerminalRun(
  runId: string,
  getRun: (runId: string) => Promise<ActorRun>,
  deps: PollDeps,
  signal?: AbortSignal,
): Promise<ActorRun> {
  validatePollDeps(deps);
  if (signal?.aborted) throw new ApifyError('aborted', 'espera abortada', { runId });

  const deadline = deps.now() + deps.timeoutMs;
  for (;;) {
    // Los errores de getRun se propagan sin convertirse en "run no encontrada".
    const run = await getRun(runId);
    if (isTerminalStatus(run.status)) return run;
    const remaining = deadline - deps.now();
    if (remaining <= 0) {
      throw new ApifyError('timeout', `la corrida ${runId} no terminó en ${deps.timeoutMs} ms`, { runId });
    }
    // Nunca se duerme más de lo que queda de presupuesto: timeoutMs es un
    // límite real de reloj aunque pollIntervalMs sea más grande.
    await deps.sleep(Math.min(deps.pollIntervalMs, remaining), signal);
  }
}
