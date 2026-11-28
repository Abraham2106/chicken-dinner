// Transporte HTTP inyectable del cliente de Apify.
// Referencias oficiales:
//   https://docs.apify.com/api/v2               (autenticación Bearer, errores, paginación)
//   https://docs.apify.com/integrations/api     (Authorization: Bearer <token>)
//   https://api.sprites.dev/v1/gateway          (connectors de Sprites)
//
// Dos modos, sin llaves en código ni en logs:
//  - token: Authorization: Bearer contra https://api.apify.com (solo uso local).
//  - gateway: https://api.sprites.dev/v1/gateway/apify/<connection_id>/<path>,
//    SIN cabecera Authorization; el credencial nunca sale del gateway.

import { ApifyError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';
export const APIFY_API_BASE = 'https://api.apify.com';

export interface HttpRequest {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  // Nombres de cabecera en minúscula.
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

// Contrato de transporte: los tests inyectan un servidor falso de node:http o
// una función simulada. Nunca se usa la red real en la suite.
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    let response: Response;
    try {
      const init: RequestInit = { method: request.method, headers: { ...request.headers } };
      if (request.body !== undefined) init.body = request.body;
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      // Solo el host: la URL completa podría contener parámetros sensibles.
      throw new ApifyError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  };
}

export type ApifyAuth =
  | { readonly kind: 'token'; readonly token: string; readonly baseUrl?: string }
  | { readonly kind: 'gateway'; readonly connectionId: string; readonly baseUrl?: string };

export interface ApifyEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly mode: ApifyAuth['kind'];
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

// Resuelve base y cabeceras según el modo. En gateway no se envía Authorization.
export function resolveEndpoint(auth: ApifyAuth): ApifyEndpoint {
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) {
      throw new ApifyError('invalid_option', 'connectionId inválido');
    }
    const baseUrl = (auth.baseUrl ?? `${SPRITES_GATEWAY_BASE}/apify/${auth.connectionId}`).replace(/\/+$/, '');
    validateBaseUrl(baseUrl);
    return { baseUrl, headers: { 'content-type': 'application/json' }, mode: 'gateway' };
  }
  if (auth.token.length === 0) throw new ApifyError('invalid_option', 'el token no puede estar vacío');
  const baseUrl = (auth.baseUrl ?? APIFY_API_BASE).replace(/\/+$/, '');
  validateBaseUrl(baseUrl);
  return {
    baseUrl,
    headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
    mode: 'token',
  };
}

function validateBaseUrl(baseUrl: string): void {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ApifyError('invalid_option', 'baseUrl debe ser http o https');
    }
  } catch (cause) {
    if (cause instanceof ApifyError) throw cause;
    throw new ApifyError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
}

export type QueryValue = string | number | boolean | undefined;

// Compone una URL sobre el base resuelto. El token NUNCA viaja en la URL: solo
// se usa la cabecera Authorization en modo token.
export function apiUrl(endpoint: ApifyEndpoint, path: string, query: Readonly<Record<string, QueryValue>> = {}): string {
  if (!path.startsWith('/')) throw new ApifyError('invalid_option', 'la ruta debe empezar por "/"');
  const url = new URL(`${endpoint.baseUrl}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
