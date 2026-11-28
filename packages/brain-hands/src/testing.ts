// Fakes y utilidades de prueba de @chicken-dinner/brain-hands.
// Exportado como "@chicken-dinner/brain-hands/testing": reloj manual,
// proveedor que registra llamadas e inyecta fallos, y un control plane HTTP
// real (node:http en 127.0.0.1) detrás del mismo adapter en memoria.
// Nada de lo que se registra contiene cuerpos, código ni variables de entorno.

import { createServer, type Server } from 'node:http';
import { systemClock, type Clock } from './clock.ts';
import { BrainHandsError } from './errors.ts';
import { createControlPlaneHandler, type HttpRequest, type HttpRequester, type HttpResponse } from './http.ts';
import { MemoryMachineProvider, type MemoryMachineProviderOptions } from './memory.ts';
import type {
  ExecRequest,
  ExecResult,
  FileEntry,
  Machine,
  MachineCreateSpec,
  MachineFilter,
  MachineProvider,
} from './port.ts';

export class ManualClock implements Clock {
  currentMs: number;

  constructor(startMs = 1_700_000_000_000) {
    this.currentMs = startMs;
  }

  nowMs(): number {
    return this.currentMs;
  }

  advance(ms: number): void {
    if (!Number.isInteger(ms) || ms < 0) {
      throw new BrainHandsError('invalid_argument', 'ms debe ser entero >= 0');
    }
    this.currentMs += ms;
  }

  set(ms: number): void {
    if (!Number.isInteger(ms) || ms < 0) {
      throw new BrainHandsError('invalid_argument', 'ms debe ser entero >= 0');
    }
    this.currentMs = ms;
  }
}

export function createManualClock(startMs?: number): ManualClock {
  return new ManualClock(startMs);
}

export type ProviderMethod =
  | 'create'
  | 'get'
  | 'list'
  | 'exec'
  | 'writeFiles'
  | 'readFile'
  | 'destroy'
  | 'reapExpired';

export interface RecordedProviderCall {
  readonly method: ProviderMethod;
  readonly id?: string;
}

export interface RecordingMachineProviderOptions {
  // Ganchos para simular reloj que avanza durante una llamada (por ejemplo,
  // una mano que se crea tarde y ya venció su TTL antes de ejecutar).
  readonly beforeCall?: (method: ProviderMethod, id: string | undefined) => void;
  readonly afterCall?: (method: ProviderMethod, id: string | undefined) => void;
}

export class RecordingMachineProvider implements MachineProvider {
  readonly calls: RecordedProviderCall[] = [];
  readonly inner: MachineProvider;
  private readonly failures = new Map<ProviderMethod, number>();
  private readonly beforeCall?: (method: ProviderMethod, id: string | undefined) => void;
  private readonly afterCall?: (method: ProviderMethod, id: string | undefined) => void;

  constructor(inner: MachineProvider, options: RecordingMachineProviderOptions = {}) {
    this.inner = inner;
    this.beforeCall = options.beforeCall;
    this.afterCall = options.afterCall;
  }

  failNext(method: ProviderMethod, times = 1): void {
    if (!Number.isInteger(times) || times < 1) {
      throw new BrainHandsError('invalid_argument', 'times debe ser entero >= 1');
    }
    this.failures.set(method, (this.failures.get(method) ?? 0) + times);
  }

  private async step<T>(method: ProviderMethod, id: string | undefined, action: () => Promise<T>): Promise<T> {
    this.calls.push(id === undefined ? { method } : { method, id });
    this.beforeCall?.(method, id);
    const remaining = this.failures.get(method) ?? 0;
    if (remaining > 0) {
      this.failures.set(method, remaining - 1);
      throw new BrainHandsError('provider_failed', `fallo inyectado en ${method}`);
    }
    const result = await action();
    this.afterCall?.(method, id);
    return result;
  }

  create(spec: MachineCreateSpec): Promise<Machine> {
    return this.step('create', undefined, () => this.inner.create(spec));
  }

  get(id: string): Promise<Machine> {
    return this.step('get', id, () => this.inner.get(id));
  }

  list(filter?: MachineFilter): Promise<readonly Machine[]> {
    return this.step('list', undefined, () => this.inner.list(filter));
  }

  exec(id: string, request: ExecRequest): Promise<ExecResult> {
    return this.step('exec', id, () => this.inner.exec(id, request));
  }

  writeFiles(id: string, files: readonly FileEntry[]): Promise<void> {
    return this.step('writeFiles', id, () => this.inner.writeFiles(id, files));
  }

  readFile(id: string, path: string): Promise<string> {
    return this.step('readFile', id, () => this.inner.readFile(id, path));
  }

  destroy(id: string): Promise<void> {
    return this.step('destroy', id, () => this.inner.destroy(id));
  }

  reapExpired(nowMs?: number): Promise<readonly string[]> {
    return this.step('reapExpired', undefined, () => this.inner.reapExpired(nowMs));
  }
}

export interface RecordedHttpRequest {
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

export interface FakeControlPlane {
  readonly baseUrl: string;
  readonly provider: MemoryMachineProvider;
  readonly requester: HttpRequester;
  readonly requests: RecordedHttpRequest[];
  close(): Promise<void>;
}

const MAX_REQUEST_BYTES = 1024 * 1024;

// Servidor HTTP falso: usado por el adapter HttpMachineProvider en la suite de
// contrato. Guarda solo método, ruta y estado; nunca guarda el cuerpo.
export async function createFakeControlPlaneServer(options: MemoryMachineProviderOptions = {}): Promise<FakeControlPlane> {
  const provider = new MemoryMachineProvider(options);
  const handler = createControlPlaneHandler(provider);
  const requests: RecordedHttpRequest[] = [];
  const server: Server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of incoming) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += buffer.byteLength;
        if (size > MAX_REQUEST_BYTES) {
          outgoing.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          outgoing.end(JSON.stringify({ error: { code: 'invalid_argument', message: 'cuerpo demasiado grande' } }));
          return;
        }
        chunks.push(buffer);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      const request: HttpRequest = {
        method: incoming.method ?? 'GET',
        path: incoming.url ?? '/',
        body: raw.length > 0 ? raw : undefined,
      };
      const response: HttpResponse = await handler(request);
      requests.push({ method: request.method, path: request.path, status: response.status });
      outgoing.writeHead(response.status, { 'content-type': 'application/json; charset=utf-8' });
      outgoing.end(response.body);
    } catch {
      outgoing.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      outgoing.end(JSON.stringify({ error: { code: 'provider_failed', message: 'fallo interno del control plane' } }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string' || !('port' in address)) {
    server.close();
    throw new BrainHandsError('provider_failed', 'no se pudo obtener el puerto del servidor falso');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const requester: HttpRequester = async (request: HttpRequest): Promise<HttpResponse> => {
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: request.method,
      headers: request.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: request.body,
      signal: AbortSignal.timeout(30_000),
    });
    return { status: response.status, body: await response.text() };
  };
  return {
    baseUrl,
    provider,
    requester,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error === undefined ? resolve() : reject(error));
    }),
  };
}

export { systemClock };
