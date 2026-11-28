// Transporte HTTP inyectable para leer criterios alojados fuera del Sprite.
// Documentación oficial del gateway de Sprites:
// https://docs.fly.io/sprites/concepts/connectors
// Formato: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
// sin cabecera Authorization (el gateway identifica al Sprite por la firma de Fly.io).
// El modo `token` es exclusivamente local: nunca se usa dentro de un Sprite y la
// credencial jamás se registra en logs ni en mensajes de error.
// Regla del calificador: https://fly.io/blog/holding-the-door-for-agents/

import { ScorerError } from './errors.ts';
import { parseCriteria } from './criteria.ts';
import type { ParsedCriteria } from './types.ts';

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

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    let response: Response;
    try {
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: { ...request.headers },
        ...(request.body === undefined ? {} : { body: request.body }),
      });
    } catch (cause) {
      throw new ScorerError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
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

export function resolveEndpoint(provider: string, auth: RemoteAuth): RemoteEndpoint {
  if (!SEGMENT.test(provider)) throw new ScorerError('invalid_option', 'proveedor inválido');
  const accept = { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.8' };
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) throw new ScorerError('invalid_option', 'connectionId inválido');
    return {
      baseUrl: `${SPRITES_GATEWAY_BASE}/${provider}/${auth.connectionId}`,
      headers: accept,
    };
  }
  if (auth.token.length === 0) throw new ScorerError('invalid_option', 'el token no puede estar vacío');
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl);
  } catch (cause) {
    throw new ScorerError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    headers: { ...accept, authorization: `Bearer ${auth.token}` },
  };
}

export interface RemoteCriteriaSource {
  readonly provider: string;
  readonly auth: RemoteAuth;
  readonly path: string;
  readonly name?: string;
}

export async function readRemoteCriteria(
  source: RemoteCriteriaSource,
  transport: HttpTransport = fetchTransport(),
): Promise<ParsedCriteria> {
  const endpoint = resolveEndpoint(source.provider, source.auth);
  if (!source.path.startsWith('/')) throw new ScorerError('invalid_option', 'path debe empezar con /');
  const url = `${endpoint.baseUrl}${source.path}`;
  const response = await transport({ method: 'GET', url, headers: endpoint.headers });
  if (response.status < 200 || response.status >= 300) {
    throw new ScorerError('transport', `HTTP ${response.status} al leer criterios de ${safeHost(url)}`, {
      status: response.status,
    });
  }
  return parseCriteria(response.body, source.name ?? url);
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
