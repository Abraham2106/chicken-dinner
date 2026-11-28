// Servidor HTTP falso, en loopback y puerto efímero, para los tests de red.
// Fuente oficial consultada: https://nodejs.org/api/http.html

import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface FakeHttpServer {
  readonly baseUrl: string;
  readonly requests: readonly {
    method: string;
    url: string;
    headers: Readonly<Record<string, string | string[] | undefined>>;
  }[];
  close(): Promise<void>;
}

export function startFakeHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<FakeHttpServer> {
  const requests: {
    method: string;
    url: string;
    headers: Readonly<Record<string, string | string[] | undefined>>;
  }[] = [];
  const server = createServer((req, res) => {
    requests.push({
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers as Readonly<Record<string, string | string[] | undefined>>,
    });
    try {
      handler(req, res);
    } catch {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('fallo del handler');
      }
    }
  });

  return new Promise<FakeHttpServer>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('no se pudo obtener el puerto del servidor falso'));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        requests,
        close: () =>
          new Promise<void>((resolveClose, rejectClose) => {
            server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
            server.closeAllConnections();
          }),
      });
    });
  });
}
