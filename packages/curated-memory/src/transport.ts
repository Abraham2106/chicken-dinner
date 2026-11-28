// Transporte HTTP inyectable para las fuentes de la memoria curada.
// El gateway de Sprites se llama SIN header Authorization: la credencial vive
// cifrada en la organización y el Sprite nunca la ve.
// Fuentes oficiales consultadas:
// - https://docs.fly.io/sprites/concepts/connectors
// - https://fly.io/connectors
// - https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
// - https://nodejs.org/api/globals.html#fetch

import { CuratedMemoryError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  readonly method: 'GET' | 'PUT' | 'POST' | 'HEAD' | 'DELETE';
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

function lowerKeys(headers: Readonly<Record<string, string>>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    result[name.toLowerCase()] = value;
  }
  return result;
}

function safeTarget(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

export const fetchTransport: HttpTransport = async (request) => {
  try {
    const init: RequestInit = {
      method: request.method,
      headers: lowerKeys(request.headers),
    };
    if (request.method !== 'HEAD' && request.body !== undefined) {
      init.body = new Uint8Array(request.body);
    }
    const response = await fetch(request.url, init);
    const buffer = await response.arrayBuffer();
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      responseHeaders[name.toLowerCase()] = value;
    });
    return {
      status: response.status,
      headers: responseHeaders,
      body: new Uint8Array(buffer),
    };
  } catch (cause) {
    throw new CuratedMemoryError(
      'transport',
      `fallo de transporte HTTP en la petición ${request.method} ${safeTarget(request.url)}`,
      { cause },
    );
  }
};

export type SourceAuth =
  | { readonly kind: 'gateway'; readonly provider: string; readonly connectionId: string }
  | { readonly kind: 'token-local'; readonly baseUrl: string; readonly token: string };

function assertNonEmpty(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new CuratedMemoryError('invalid_option', `${field} no puede estar vacío`);
  }
}

export function gatewayUrl(provider: string, connectionId: string, path: string): URL {
  assertNonEmpty(provider, 'provider');
  assertNonEmpty(connectionId, 'connectionId');
  assertNonEmpty(path, 'path');
  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new CuratedMemoryError(
        'invalid_option',
        'path contiene un segmento vacío o un segmento "." / ".." no permitido',
      );
    }
  }
  return new URL(
    [
      SPRITES_GATEWAY_BASE,
      encodeURIComponent(provider),
      encodeURIComponent(connectionId),
      ...segments.map((segment) => encodeURIComponent(segment)),
    ].join('/'),
  );
}

export function buildSourceRequest(input: {
  readonly auth: SourceAuth;
  readonly path: string;
  readonly method?: 'GET';
  readonly allowLocalToken?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}): HttpRequest {
  const method = input.method ?? 'GET';
  const headers = lowerKeys(input.headers ?? {});

  if (input.auth.kind === 'gateway') {
    delete headers['authorization'];
    return { method, url: gatewayUrl(input.auth.provider, input.auth.connectionId, input.path), headers };
  }

  if (input.allowLocalToken !== true) {
    throw new CuratedMemoryError(
      'invalid_option',
      'el modo directo con token está permitido solo en local; usa el gateway de Sprites o activa allowLocalToken explícitamente',
    );
  }
  assertNonEmpty(input.auth.baseUrl, 'baseUrl');
  assertNonEmpty(input.auth.token, 'token');
  const base = input.auth.baseUrl.replace(/\/+$/, '');
  const path = input.path.startsWith('/') ? input.path : `/${input.path}`;
  let url: URL;
  try {
    url = new URL(`${base}${path}`);
  } catch (cause) {
    throw new CuratedMemoryError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  headers['authorization'] = `Bearer ${input.auth.token}`;
  return { method, url, headers };
}

export function assertHttpSuccess(response: HttpResponse, context: string): void {
  if (response.status >= 200 && response.status < 300) {
    return;
  }
  const detail = new TextDecoder().decode(response.body).replace(/\s+/g, ' ').slice(0, 200);
  throw new CuratedMemoryError('remote', `${context}: respuesta HTTP ${response.status}: ${detail}`, {
    status: response.status,
  });
}

export function header(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}
