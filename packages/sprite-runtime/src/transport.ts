// Ejecutor inyectable: los services se registran con el CLI `sprite-env`, que
// habla con el socket de gestión del runtime. Referencia:
// https://docs.fly.io/sprites/concepts/services.md
// El ejecutor por defecto usa node:child_process; las pruebas inyectan uno falso.
// Nunca se registran ni se devuelven variables de entorno en mensajes de error.

import { spawn } from 'node:child_process';
import { RuntimeError } from './errors.ts';

export interface ExecRequest {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type Executor = (request: ExecRequest) => Promise<ExecResult>;

export const DEFAULT_EXEC_TIMEOUT_MS = 30_000;

export function assertExecRequest(request: ExecRequest): void {
  if (!Array.isArray(request.argv) || request.argv.length === 0) {
    throw new RuntimeError('invalid_argument', 'argv no puede estar vacío');
  }
  if (request.argv.some((part) => typeof part !== 'string' || part.length === 0)) {
    throw new RuntimeError('invalid_argument', 'todo elemento de argv debe ser texto no vacío');
  }
  if (request.timeoutMs !== undefined && (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0)) {
    throw new RuntimeError('invalid_argument', 'timeoutMs debe ser > 0');
  }
}

export function systemExecutor(): Executor {
  return (request: ExecRequest): Promise<ExecResult> => {
    assertExecRequest(request);
    if (request.signal?.aborted) {
      return Promise.reject(new RuntimeError('executor_failed', 'ejecución cancelada antes de iniciar'));
    }
    return new Promise<ExecResult>((resolve, reject) => {
      const program = request.argv[0];
      if (program === undefined) {
        reject(new RuntimeError('invalid_argument', 'argv sin programa'));
        return;
      }
      let child;
      try {
        child = spawn(program, [...request.argv.slice(1)], {
          cwd: request.cwd,
          env: { ...process.env, ...(request.env ?? {}) },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (cause) {
        reject(new RuntimeError('executor_failed', 'no se pudo iniciar el proceso', { cause }));
        return;
      }
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = (): void => finish(new RuntimeError('executor_failed', 'ejecución cancelada'));
      const cleanup = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        request.signal?.removeEventListener('abort', onAbort);
      };
      const finish = (error: Error | null, result?: ExecResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error !== null) {
          if (!child.killed) child.kill('SIGKILL');
          reject(error);
        } else if (result !== undefined) {
          resolve(result);
        }
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });
      if (request.timeoutMs !== undefined) {
        timer = setTimeout(() => finish(new RuntimeError('executor_failed', 'timeout al ejecutar')), request.timeoutMs);
      }
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', (cause: Error) => finish(new RuntimeError('executor_failed', 'fallo del proceso hijo', { cause })));
      child.on('close', (code: number | null) => {
        finish(null, {
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          exitCode: code ?? -1,
        });
      });
    });
  };
}
