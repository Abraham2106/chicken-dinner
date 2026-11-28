// Transporte HTTP inyectable para el reconstructor de Sprites.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/concepts/connectors.md
// - https://docs.fly.io/sprites/quickstart.md
// El gateway identifica al Sprite por su identidad de Fly.io: jamás se envía
// Authorization. El modo con token queda restringido a uso local.

import { SpriteRebuildError, isSpriteRebuildError } from './errors.ts';
import type { HttpRequest, HttpTransport, HttpResponse, RemoteAuth } from './types.ts';

export const SPRITES_API_BASE = 'https://api.sprites.dev';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export const GATEWAY_LIST_URL = 'https://api.sprites.dev/v1/gateway/list';

const SEGMENT = /^[A-Za-z0-9_.-]+$/;
const UNSAFE_PATH_CHAR = /[\u0000\r\n]/;

function validateSegment(value: string, label: string): void {
  if (typeof value !== 'string' || !SEGMENT.test(value) || value === '.' || value === '..') {
    throw new SpriteRebuildError('invalid_input', `${label} inválido`);
  }
}

function validatePath(path: string): void {
  if (typeof path !== 'string' || !path.startsWith('/') || UNSAFE_PATH_CHAR.test(path)) {
    throw new SpriteRebuildError('invalid_input', 'path inválido');
  }
}

function encodePath(path: string): string {
  return path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

export function gatewayUrl(provider: string, connectionId: string, path: string): string {
  validateSegment(provider, 'provider');
  validateSegment(connectionId, 'connectionId');
  validatePath(path);
  return `${SPRITES_GATEWAY_BASE}/${provider}/${connectionId}${encodePath(path)}`;
}

export function resolveRemoteEndpoint(
  auth: RemoteAuth,
  path: string,
): { url: string; headers: Readonly<Record<string, string>> } {
  validatePath(path);
  if (auth.kind === 'gateway') {
    return {
      url: gatewayUrl(auth.provider, auth.connectionId, path),
      headers: { 'content-type': 'application/json' },
    };
  }
  if (typeof auth.token !== 'string' || auth.token.length === 0) {
    throw new SpriteRebuildError('invalid_input', 'el token no puede estar vacío');
  }
  let baseUrl: string;
  try {
    baseUrl = new URL(auth.baseUrl).href.replace(/\/+$/, '');
  } catch {
    throw new SpriteRebuildError('invalid_input', 'baseUrl no es una URL válida');
  }
  return {
    url: `${baseUrl}${path}`,
    headers: { authorization: `Bearer ${auth.token}` },
  };
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = { method: request.method, headers: { ...request.headers } };
    if (request.body !== undefined) init.body = request.body;
    if (request.timeoutMs !== undefined) {
      if (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0) {
        throw new SpriteRebuildError('invalid_input', 'timeoutMs inválido');
      }
      init.signal = AbortSignal.timeout(request.timeoutMs);
    }
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new SpriteRebuildError('transport_failed', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    return { status: response.status, body: await response.text() };
  };
}

export async function readJson<T>(
  transport: HttpTransport,
  request: HttpRequest,
  validate: (value: unknown) => T,
): Promise<T> {
  const response = await transport(request);
  const size = response.body.length;
  if (response.status < 200 || response.status >= 300) {
    throw new SpriteRebuildError('api_error', `respuesta HTTP ${response.status} (${size} caracteres)`, {
      status: response.status,
    });
  }
  let value: unknown;
  try {
    value = JSON.parse(response.body);
  } catch (cause) {
    throw new SpriteRebuildError(
      'api_error',
      `JSON inválido en respuesta HTTP ${response.status} (${size} caracteres)`,
      { status: response.status, cause },
    );
  }
  try {
    return validate(value);
  } catch (cause) {
    if (isSpriteRebuildError(cause)) throw cause;
    throw new SpriteRebuildError(
      'api_error',
      `validación fallida en respuesta HTTP ${response.status} (${size} caracteres)`,
      { status: response.status, cause },
    );
  }
}

export function joinUrlPath(base: string, path: string): string {
  const root = base.replace(/\/+$/, '');
  const tail = path.replace(/^\/+/, '');
  return `${root}/${tail}`;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
