// Servidor HTTP falso para los tests del adapter Decisions. Escucha sólo en
// 127.0.0.1 en un puerto efímero: nunca sale de la máquina. Captura cada
// petición y delega la respuesta en un handler inyectado.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

export interface FakeResponse {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type DecisionsHandler = (request: CapturedRequest) => FakeResponse | Promise<FakeResponse>;

export interface FakeDecisionsServer {
  readonly url: string;
  readonly requests: readonly CapturedRequest[];
  close(): Promise<void>;
}

export function jsonResponse(status: number, payload: unknown): FakeResponse {
  return { status, body: JSON.stringify(payload) ?? 'null' };
}

export function answers(entries: Readonly<Record<string, unknown>>): FakeResponse {
  return jsonResponse(200, { answers: entries, model: 'fake', usage: {} });
}

export async function startFakeDecisionsServer(handler: DecisionsHandler): Promise<FakeDecisionsServer> {
  const requests: CapturedRequest[] = [];

  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      // IncomingMessage.url viene en forma origin (`/api/alpha/decisions`);
      // el contrato quiere comprobar la URL completa que recibió el servidor.
      const host = req.headers['host'] ?? `127.0.0.1:${req.socket.localPort}`;
      const request: CapturedRequest = {
        method: req.method ?? '',
        url: `http://${host}${req.url ?? ''}`,
        headers: { ...req.headers },
        body,
      };
      requests.push(request);
      void Promise.resolve()
        .then(() => handler(request))
        .then((response) => {
          res.writeHead(response.status, { 'content-type': 'application/json', ...response.headers });
          res.end(response.body);
        })
        .catch(() => {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'handler del servidor falso falló' }));
        });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
