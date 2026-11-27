// Transporte HTTP inyectable para los adapters remotos (Turso, Upstash, Cloudflare).
// Dos modos de autenticación:
//  - token directo: Authorization Bearer contra la URL base del proveedor.
//  - gateway de connectors de Sprites: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    sin cabecera Authorization; el credencial nunca sale del gateway.
// Referencia del gateway: https://api.sprites.dev/v1/gateway (connectors de Sprites).

import { KvError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

// Contrato de transporte: cualquier función que resuelva una petición HTTP.
// Los tests inyectan servidores falsos o funciones simuladas sin tocar la red.
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = { method: request.method, headers: { ...request.headers } };
    if (request.body !== undefined) init.body = request.body;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      const host = safeHost(request.url);
      throw new KvError('transport', `fallo de red con ${host}`, { cause });
    }
    return { status: response.status, body: await response.text() };
  };
}

export type RemoteAuth =
  | { readonly kind: 'token'; readonly baseUrl: string; readonly token: string }
  | { readonly kind: 'gateway'; readonly connectionId: string };

export interface RemoteEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

// Resuelve la URL base y las cabeceras según el modo de autenticación.
export function resolveEndpoint(provider: string, auth: RemoteAuth): RemoteEndpoint {
  if (!SEGMENT.test(provider)) throw new KvError('invalid_option', 'proveedor inválido');
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) throw new KvError('invalid_option', 'connectionId inválido');
    const baseUrl = `${SPRITES_GATEWAY_BASE}/${provider}/${auth.connectionId}`;
    return { baseUrl, headers: { 'content-type': 'application/json' } };
  }
  if (auth.token.length === 0) throw new KvError('invalid_option', 'el token no puede estar vacío');
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl);
  } catch (cause) {
    throw new KvError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  const baseUrl = parsed.href.replace(/\/+$/, '');
  return {
    baseUrl,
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
