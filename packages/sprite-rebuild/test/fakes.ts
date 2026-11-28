// Servidor HTTP falso sobre node:http en puerto efímero de 127.0.0.1.
// No sustituye a la implementación bajo prueba: el código de producción usa
// `fetchTransport` de verdad y solo se reescribe el host en el fetch inyectado
// para que las URLs fijas de api.sprites.dev lleguen a este servidor local.
// Cada petición se registra para comprobar método, ruta, cabeceras y cuerpo.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface FakeReply {
  readonly status: number;
  readonly body: string;
  readonly contentType?: string;
}

export interface FakeHttpServer {
  readonly baseUrl: string;
  readonly requests: readonly RecordedRequest[];
  close(): Promise<void>;
}

export type FakeHandler = (request: RecordedRequest) => FakeReply | Promise<FakeReply>;

export function jsonReply(value: unknown, status = 200): FakeReply {
  return { status, contentType: 'application/json', body: JSON.stringify(value) };
}

export function textReply(body: string, status = 200): FakeReply {
  return { status, contentType: 'text/plain', body };
}

function headerMap(request: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
    else if (Array.isArray(value)) out[key.toLowerCase()] = value.join(', ');
  }
  return out;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

function listen(server: Server): Promise<AddressInfo> {
  return new Promise<AddressInfo>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('servidor falso sin puerto'));
        return;
      }
      resolve(address);
    });
  });
}

export async function startFakeHttp(handler: FakeHandler): Promise<FakeHttpServer> {
  const requests: RecordedRequest[] = [];
  const server = createServer();
  server.on('request', (request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      try {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        const recorded: RecordedRequest = {
          method: request.method ?? 'GET',
          path: url.pathname,
          headers: headerMap(request),
          body: await readBody(request),
        };
        requests.push(recorded);
        const reply = await handler(recorded);
        response.writeHead(reply.status, { 'content-type': reply.contentType ?? 'application/json' });
        response.end(reply.body);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'fallo del servidor falso';
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: message }));
      }
    })();
  });
  const address = await listen(server);
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }),
  };
}

/** Redirige las URLs fijas del gateway/API a un servidor falso local. */
export function redirectFetch(origin: string): typeof fetch {
  const base = origin.replace(/\/+$/, '');
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const original = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(original);
    return await fetch(`${base}${url.pathname}${url.search}`, init);
  };
}
