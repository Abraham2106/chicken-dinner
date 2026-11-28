// Transporte HTTP inyectable para el flujo 402. Dos modos:
//  - directo: Authorization Bearer contra la URL base del proveedor (solo local).
//  - gateway de connectors de Sprites:
//    https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    sin cabecera Authorization; la credencial nunca sale del gateway.
// Referencia del gateway: https://fly.io/sprites/agent-ready.md y
// https://api.sprites.dev/v1/gateway

import { Http402Error } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = { method: request.method, headers: { ...request.headers } };
    if (request.body !== undefined) init.body = request.body;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new Http402Error('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

export function getHeader(response: HttpResponse, name: string): string | null {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(response.headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return null;
}

export type RemoteAuth =
  | { readonly kind: 'gateway'; readonly provider: string; readonly connectionId: string }
  | { readonly kind: 'direct'; readonly baseUrl: string; readonly token: string };

export interface RemoteEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function resolveEndpoint(auth: RemoteAuth): RemoteEndpoint {
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.provider)) throw new Http402Error('invalid_option', 'proveedor inválido');
    if (!SEGMENT.test(auth.connectionId)) throw new Http402Error('invalid_option', 'connectionId inválido');
    return {
      baseUrl: `${SPRITES_GATEWAY_BASE}/${auth.provider}/${auth.connectionId}`,
      headers: { 'content-type': 'application/json' },
    };
  }
  if (auth.token.length === 0) throw new Http402Error('invalid_option', 'el token no puede estar vacío');
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl);
  } catch (cause) {
    throw new Http402Error('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
