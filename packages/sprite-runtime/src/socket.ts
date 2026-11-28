// Cliente HTTP sobre el socket de gestión de Sprite (Tasks API). Referencia:
// https://docs.fly.io/sprites/keeping-sprites-running.md
// Todas las peticiones van a `/.sprite/api.sock` con host virtual `sprite`,
// JSON en el cuerpo y sin cabecera Authorization. El transporte es inyectable:
// los tests sustituyen el requester por un servidor falso y never tocan la red.

import { request as httpRequest } from 'node:http';
import { RuntimeError, isRuntimeError } from './errors.ts';

export const DEFAULT_SOCKET_PATH = '/.sprite/api.sock';
export const SPRITE_VHOST = 'sprite';

export type SocketMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface SocketRequest {
  readonly method: SocketMethod;
  readonly path: string;
  readonly body?: unknown;
}

export interface SocketResponse {
  readonly status: number;
  readonly body: string;
}

export type SocketTransport = (request: SocketRequest) => Promise<SocketResponse>;

export interface RawHttpRequest {
  readonly socketPath: string;
  readonly method: SocketMethod;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface RawHttpResponse {
  readonly status: number;
  readonly body: string;
}

export type RawHttpRequester = (request: RawHttpRequest) => Promise<RawHttpResponse>;

export function nodeHttpRequester(request: RawHttpRequest): Promise<RawHttpResponse> {
  return new Promise<RawHttpResponse>((resolve, reject) => {
    const req = httpRequest(
      {
        socketPath: request.socketPath,
        method: request.method,
        path: request.path,
        headers: { ...request.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', (cause: Error) => reject(new RuntimeError('transport_failed', 'error leyendo la respuesta del socket', { cause })));
      },
    );
    req.on('error', (cause: Error) => reject(new RuntimeError('transport_failed', 'error conectando al socket de gestión', { cause })));
    if (request.body !== undefined) req.write(request.body);
    req.end();
  });
}

export function unixSocketTransport(
  socketPath: string = DEFAULT_SOCKET_PATH,
  requester: RawHttpRequester = nodeHttpRequester,
): SocketTransport {
  return async (request: SocketRequest): Promise<SocketResponse> => {
    if (socketPath.length === 0) throw new RuntimeError('invalid_argument', 'socketPath no puede estar vacío');
    const path = request.path.startsWith('/') ? request.path : `/${request.path}`;
    const headers: Record<string, string> = { host: SPRITE_VHOST };
    let body: string | undefined;
    if (request.body !== undefined) {
      body = JSON.stringify(request.body);
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(body, 'utf8'));
    }
    try {
      const response = await requester({ socketPath, method: request.method, path, headers, body });
      return { status: response.status, body: response.body };
    } catch (error) {
      if (isRuntimeError(error)) throw error;
      throw new RuntimeError('transport_failed', 'fallo en el transporte del socket de gestión', { cause: error });
    }
  };
}
