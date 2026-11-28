// Servidor HTTP falso, solo en 127.0.0.1, para probar el transporte de provenance.
// Sirve /docs/politica.md (modo token) y /v1/gateway/box/conn-123/docs/politica.md
// (modo gateway). En modo gateway rechaza cualquier cabecera Authorization; en modo
// token exige exactamente "Bearer <token>". Ninguna petición sale de la máquina.
import { createServer } from 'node:http';

export const FIXTURE_BODY = 'contenido fijo de la política\n';

export interface FakeSourceOptions {
  readonly basePath?: string;
  readonly rejectAuthorization?: boolean;
  readonly bearerToken?: string;
  readonly status?: number;
}

export interface FakeRequest {
  readonly path: string;
  readonly authorization: string | undefined;
}

export interface FakeSource {
  readonly base: string;
  readonly requests: readonly FakeRequest[];
  close(): Promise<void>;
}

export async function startFakeSource(options: FakeSourceOptions = {}): Promise<FakeSource> {
  const basePath = options.basePath ?? '';
  const requests: FakeRequest[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const authorization = req.headers['authorization'];
    requests.push({ path: url.pathname, authorization });

    if (options.rejectAuthorization && authorization !== undefined) {
      res.writeHead(401, { 'content-type': 'text/plain' });
      return res.end('el gateway no debe recibir Authorization');
    }
    if (options.bearerToken !== undefined && authorization !== `Bearer ${options.bearerToken}`) {
      res.writeHead(401, { 'content-type': 'text/plain' });
      return res.end('token ausente o inválido');
    }

    const status = options.status ?? 200;
    if (status !== 200) {
      res.writeHead(status, { 'content-type': 'text/plain' });
      return res.end('error del servidor falso');
    }
    if (url.pathname === `${basePath}/docs/politica.md` || url.pathname === '/docs/politica.md') {
      res.writeHead(200, { 'content-type': 'text/markdown' });
      return res.end(FIXTURE_BODY);
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('ruta desconocida');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor sin puerto');
  return {
    base: `http://127.0.0.1:${address.port}${basePath}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
