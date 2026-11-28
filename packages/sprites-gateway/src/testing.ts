// Utilidades de prueba exportadas como "@chicken-dinner/sprites-gateway/testing".
// Servidores falsos de node:http, transportes scriptados, reloj manual y
// esperas controladas: ningún test necesita red real ni duerme de verdad.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GatewayError } from './errors.ts';
import type { HttpRequest, HttpResponse, HttpTransport } from './http.ts';

export interface FakeServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export async function startFakeServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<FakeServer> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type ScriptStep =
  | { readonly kind: 'response'; readonly status: number; readonly body?: string; readonly headers?: Record<string, string> }
  | { readonly kind: 'error'; readonly error: unknown };

export function respond(status: number, body = '', headers: Record<string, string> = {}): ScriptStep {
  return { kind: 'response', status, body, headers };
}

export function failWith(error: unknown): ScriptStep {
  return { kind: 'error', error };
}

export interface ScriptedTransport {
  readonly transport: HttpTransport;
  readonly calls: readonly HttpRequest[];
  readonly remaining: number;
}

export function scriptedTransport(steps: readonly ScriptStep[]): ScriptedTransport {
  const queue = [...steps];
  const calls: HttpRequest[] = [];
  return {
    transport: async (request: HttpRequest): Promise<HttpResponse> => {
      calls.push(request);
      const step = queue.shift();
      if (step === undefined) throw new Error('el transporte scriptado se quedó sin respuestas');
      if (step.kind === 'error') throw step.error;
      return { status: step.status, body: step.body ?? '', headers: { ...step.headers } };
    },
    get calls(): readonly HttpRequest[] {
      return calls;
    },
    get remaining(): number {
      return queue.length;
    },
  };
}

export interface ManualClock {
  now(): number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

interface PendingSleep {
  readonly ms: number;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
  readonly signal: AbortSignal | undefined;
}

export interface ControlledSleep {
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly delays: readonly number[];
  readonly pending: number;
  releaseAll(): void;
}

export function createControlledSleep(): ControlledSleep {
  const delays: number[] = [];
  const pending: PendingSleep[] = [];
  return {
    sleep: (ms: number, signal?: AbortSignal): Promise<void> => {
      delays.push(ms);
      return new Promise<void>((resolve, reject) => {
        const entry: PendingSleep = { ms, resolve, reject, signal };
        pending.push(entry);
        if (signal !== undefined) {
          signal.addEventListener(
            'abort',
            () => {
              const index = pending.indexOf(entry);
              if (index >= 0) pending.splice(index, 1);
              reject(new GatewayError('aborted', 'espera abortada'));
            },
            { once: true },
          );
        }
      });
    },
    get delays(): readonly number[] {
      return delays;
    },
    get pending(): number {
      return pending.length;
    },
    releaseAll(): void {
      while (pending.length > 0) {
        const entry = pending.shift();
        entry?.resolve();
      }
    },
  };
}
