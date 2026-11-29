// Transporte HTTP inyectable y resolución de bases para Box.
// Documentación oficial leída:
//  - https://developer.box.com/reference/
//  - https://developer.box.com/guides/authentication (Authorization: Bearer <token>)
//  - https://developer.box.com/guides/getting-started/free-developer-plan
//  - https://docs.fly.io/sprites/concepts/connectors
//    gateway: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>, sin Authorization.
// Modo directo (token) solo para uso local: el token vive en el connector de Sprites, nunca en código ni logs.

import { BoxError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway/box';
export const BOX_API_BASE = 'https://api.box.com/2.0';
export const BOX_UPLOAD_BASE = 'https://upload.box.com/api/2.0';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

// Los tests inyectan un servidor falso de node:http; la librería no depende de fetchglobal salvo por defecto.
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export type BoxAuth =
  | { readonly kind: 'token'; readonly accessToken: string }
  | { readonly kind: 'gateway'; readonly connectionId: string };

export interface BoxBases {
  readonly apiBase: string;
  readonly uploadBase: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface BoxBaseOverrides {
  readonly apiBase?: string;
  readonly uploadBase?: string;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function resolveBases(auth: BoxAuth, overrides: BoxBaseOverrides = {}): BoxBases {
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) throw new BoxError('invalid_option', 'connectionId inválido');
    const base = `${SPRITES_GATEWAY_BASE}/${auth.connectionId}`;
    return {
      apiBase: overrides.apiBase ?? `${base}/2.0`,
      // Ruta de subida del conector Box (usage_snippet de /v1/gateway/list,
      // comprobado en vivo el 28 nov 2026): /upload/files/content, no /api/2.0.
      uploadBase: overrides.uploadBase ?? `${base}/upload`,
      headers: {},
    };
  }
  if (auth.accessToken.length === 0) throw new BoxError('invalid_option', 'el token no puede estar vacío');
  return {
    apiBase: overrides.apiBase ?? BOX_API_BASE,
    uploadBase: overrides.uploadBase ?? BOX_UPLOAD_BASE,
    headers: { authorization: `Bearer ${auth.accessToken}` },
  };
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request) => {
    let response: Response;
    try {
      const body = request.body === undefined || request.method === 'HEAD' ? undefined : new Uint8Array(request.body);
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: { ...request.headers },
        body,
        signal: request.signal,
      });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        throw new BoxError('aborted', 'petición cancelada', { cause });
      }
      // Solo el host: una URL completa podría filtrar un token en la query.
      let host = 'host desconocido';
      try {
        host = new URL(request.url).host;
      } catch {
        // se mantiene el valor seguro
      }
      throw new BoxError('transport', `fallo de red con ${host}`, { cause });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const body = request.method === 'HEAD' ? new Uint8Array() : new Uint8Array(await response.arrayBuffer());
    return { status: response.status, headers, body };
  };
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

export function withQuery(base: string, params: Readonly<Record<string, string | number | boolean | undefined>>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  const suffix = query.toString();
  return suffix === '' ? base : `${base}?${suffix}`;
}

export function textOf(body: Uint8Array): string {
  return new TextDecoder().decode(body);
}

export function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function parseJson(body: Uint8Array, context: string): unknown {
  try {
    return JSON.parse(textOf(body)) as unknown;
  } catch (cause) {
    throw new BoxError('unexpected_response', `${context}: JSON inválido`, { cause });
  }
}
