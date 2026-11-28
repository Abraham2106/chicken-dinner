// Transporte HTTP inyectable y servidor node:http de referencia.
//
// Documentación oficial consultada:
// - https://nodejs.org/api/http.html#httpcreateserveroptions-requestlistener
// - https://nodejs.org/api/globals.html#fetch
// - https://www.rfc-editor.org/rfc/rfc9110#name-405-method-not-allowed
//
// No se envían credenciales: FACTS.json se sirve como dato público. Los
// errores de transporte se tipan; nunca se convierten en una respuesta vacía.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isProofSiteError, ProofSiteError } from './errors.ts';
import type { RequestHandler } from './types.ts';

export interface HttpRequest {
  readonly method: 'GET' | 'HEAD';
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export const fetchTransport: HttpTransport = async (request) => {
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { ...request.headers },
    });
    const body = await response.arrayBuffer();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: new Uint8Array(body) };
  } catch (cause) {
    throw new ProofSiteError('transport', `fallo de transporte HTTP en ${request.method} ${request.url.pathname}`, {
      cause,
    });
  }
};

export interface ListeningServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  if (res.writableEnded || res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

// Un error nunca se transforma en un "no" (404) ni en una lista vacía: los
// fallos de configuración/red tienen su propio código y su propio mensaje.
export function writeHttpError(res: ServerResponse, error: unknown): void {
  if (isProofSiteError(error)) {
    const base = { code: error.code, message: error.message, ...(error.path === null ? {} : { path: error.path }) };
    if (error.code === 'not_found') {
      sendJson(res, 404, { error: 'not_found', ...base });
      return;
    }
    if (error.code === 'method_not_allowed') {
      sendJson(res, 405, { error: 'method_not_allowed', ...base }, { Allow: 'GET, HEAD' });
      return;
    }
    if (error.code === 'invalid_option' || error.code === 'invalid_facts') {
      sendJson(res, 500, { error: 'site_unavailable', ...base });
      return;
    }
    if (error.code === 'io' || error.code === 'transport' || error.code === 'remote') {
      sendJson(res, 502, { error: 'source_unavailable', ...base });
      return;
    }
  }
  sendJson(res, 500, {
    error: 'internal',
    code: 'internal',
    message: 'No se pudo generar el sitio de prueba; consulte ESTADO.md',
  });
}

function handlerError(res: ServerResponse, error: unknown): void {
  if (res.writableEnded) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  writeHttpError(res, error);
}

export async function listenHttp(
  handler: RequestHandler,
  host = '127.0.0.1',
  port = 0,
): Promise<ListeningServer> {
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void Promise.resolve()
      .then(() => handler(req, res))
      .catch((error: unknown) => handlerError(res, error));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new ProofSiteError('internal', 'el servidor HTTP no devolvió una dirección válida');
  }
  const boundPort = (address as AddressInfo).port;
  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
