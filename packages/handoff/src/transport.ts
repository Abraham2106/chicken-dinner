// Transporte HTTP inyectable del store remoto de relevos.
//
// Referencias oficiales leídas antes de escribir este cliente:
//  - Gateway de connectors de Sprites:
//    https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    y listado en https://api.sprites.dev/v1/gateway/list
//    Sin cabecera Authorization: la credencial nunca sale del gateway.
//  - Modo directo con token (Bearer) reservado a ejecución local, nunca dentro de un Sprite.
//  - Motivation del formato: https://www.completeskeptic.com/p/kv-cache-rules-everything-around
//    y https://www.latentspace.fun/ (post de Ash sobre continuidad entre sesiones).

import { parseHandoff, serializeHandoff } from './codec.ts';
import { HandoffError, isHandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import type { Handoff } from './types.ts';
import type { HandoffStore } from './store.ts';
import { ID_PATTERN } from './types.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  readonly method: 'GET' | 'PUT';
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
    const init: RequestInit = { method: request.method, headers: { ...request.headers } };
    if (request.body !== undefined) init.body = request.body;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new HandoffError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    return { status: response.status, body: await response.text() };
  };
}

export type RemoteAuth =
  | { readonly kind: 'gateway'; readonly provider: string; readonly connectionId: string }
  | { readonly kind: 'token'; readonly baseUrl: string; readonly token: string };

export interface RemoteEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

// '.' y '..' pasarían el patrón pero la URL normalizada escaparía del
// connector: la credencial del gateway se elige por la ruta del segmento.
function safeSegment(value: string): boolean {
  return SEGMENT.test(value) && value !== '.' && value !== '..';
}

export function resolveEndpoint(auth: RemoteAuth): RemoteEndpoint {
  if (auth.kind === 'gateway') {
    if (!safeSegment(auth.provider)) throw new HandoffError('invalid_option', 'provider inválido');
    if (!safeSegment(auth.connectionId)) throw new HandoffError('invalid_option', 'connectionId inválido');
    return {
      baseUrl: `${SPRITES_GATEWAY_BASE}/${auth.provider}/${auth.connectionId}`,
      headers: { 'content-type': 'application/json' },
    };
  }
  if (auth.token.length === 0) throw new HandoffError('invalid_option', 'el token no puede estar vacío');
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl);
  } catch (cause) {
    throw new HandoffError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
  };
}

export interface RemoteHandoffStoreOptions {
  readonly auth: RemoteAuth;
  readonly transport?: HttpTransport;
  readonly name?: string;
  readonly pathPrefix?: string;
}

export function createRemoteHandoffStore(options: RemoteHandoffStoreOptions): HandoffStore {
  const transport = options.transport ?? fetchTransport();
  const endpoint = resolveEndpoint(options.auth);
  const prefix = options.pathPrefix ?? 'handoffs';
  if (!safeSegment(prefix)) throw new HandoffError('invalid_option', 'pathPrefix inválido');
  const collection = `${endpoint.baseUrl}/${prefix}`;

  async function call(method: 'GET' | 'PUT', url: string, body?: string): Promise<HttpResponse> {
    try {
      return await transport({ method, url, headers: endpoint.headers, ...(body === undefined ? {} : { body }) });
    } catch (cause) {
      if (isHandoffError(cause)) throw cause;
      throw new HandoffError('transport', `fallo de transporte con ${safeHost(url)}`, { cause });
    }
  }

  return {
    name: options.name ?? 'remote',
    async read(id: string): Promise<Handoff> {
      if (!ID_PATTERN.test(id)) throw new HandoffError('invalid_option', `id de relevo inválido: ${id}`);
      const response = await call('GET', `${collection}/${id}.json`);
      if (response.status === 404) throw new HandoffError('not_found', `no existe el relevo ${id}`);
      if (response.status < 200 || response.status >= 300) {
        throw new HandoffError('api', `HTTP ${response.status} al leer ${id}`, { status: response.status });
      }
      return parseHandoff(response.body);
    },
    async write(handoff: Handoff): Promise<void> {
      const value = assertHandoff(handoff);
      const response = await call('PUT', `${collection}/${value.id}.json`, serializeHandoff(value));
      if (response.status < 200 || response.status >= 300) {
        throw new HandoffError('api', `HTTP ${response.status} al escribir ${value.id}`, { status: response.status });
      }
    },
    async list(): Promise<readonly string[]> {
      const response = await call('GET', collection);
      if (response.status === 404) throw new HandoffError('not_found', 'no existe la colección de relevos');
      if (response.status < 200 || response.status >= 300) {
        throw new HandoffError('api', `HTTP ${response.status} al listar relevos`, { status: response.status });
      }
      let value: unknown;
      try {
        value = JSON.parse(response.body) as unknown;
      } catch (cause) {
        throw new HandoffError('api', 'la API devolvió JSON inválido al listar', { cause });
      }
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && ID_PATTERN.test(item))) {
        throw new HandoffError('api', 'la API devolvió una lista de relevos inesperada');
      }
      return [...value].sort();
    },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
