// Resolución de endpoints y llamadas HTTP a las tres planes de Pinecone:
// control (api.pinecone.io), inference (api.pinecone.io) y data (host del índice).
// El modo gateway usa https://api.sprites.dev/v1/gateway/pinecone/<connection_id>/...
// y NO envía cabecera Authorization ni Api-Key: el gateway adjunta la credencial.
//   https://docs.fly.io/sprites/concepts/connectors
//   https://docs.pinecone.io/reference/api/authentication
//
// Forma del conector Pinecone en el gateway, comprobada en vivo el 28 nov 2026
// (usage_snippet de /v1/gateway/list y respuestas reales):
//   control:  <conector>/indexes            (GET → 200)
//   datos:    <conector>/indexes/<nombre>/... (el gateway resuelve el host)
//   /control, /inference y /data/<host> → 403 "endpoint is not supported".
// Inference (/embed, /rerank) va en la raíz del conector; esa ruta no está
// confirmada en vivo todavía.

import { PineconeError, assertStatus } from './errors.ts';
import { canonicalHeaders, fetchTransport, type HttpMethod, type HttpRequest, type HttpResponse, type HttpTransport } from './http.ts';
import { API_VERSION, PINECONE_CONTROL_BASE, SPRITES_GATEWAY_BASE, type AuthMode, type Plane } from './types.ts';

export interface Endpoint {
  readonly plane: Plane;
  readonly baseUrl: string;
  readonly mode: AuthMode;
  readonly headers: Readonly<Record<string, string>>;
}

export type PineconeAuth =
  | {
      readonly kind: 'token';
      readonly token: string;
      readonly controlBaseUrl?: string;
      readonly inferenceBaseUrl?: string;
      /** Solo desarrollo: base explícita de la data plane (por defecto https://<host>). */
      readonly dataBaseUrl?: string;
    }
  | { readonly kind: 'gateway'; readonly connectionId: string; readonly baseUrl?: string; readonly dataPrefix?: string };

export interface RequestOptions {
  readonly method?: HttpMethod;
  readonly body?: unknown;
  readonly query?: Readonly<Record<string, string | number | boolean>>;
  readonly signal?: AbortSignal;
  /** Sustituye content-type (por ejemplo application/x-ndjson en records/upsert). */
  readonly contentType?: string;
}

export interface CallerOptions {
  readonly auth: PineconeAuth;
  readonly transport?: HttpTransport;
  readonly apiVersion?: string;
  readonly indexHost?: string;
  readonly indexName?: string;
}

export interface ApiCaller {
  readonly mode: AuthMode;
  readonly apiVersion: string;
  readonly indexHost: string | null;
  readonly indexName: string | null;
  /** El nombre es obligatorio en modo gateway: la data plane va por /indexes/<nombre>. */
  setIndexHost(host: string, name?: string): void;
  request(plane: Plane, path: string, options?: RequestOptions): Promise<HttpResponse>;
  json<T>(plane: Plane, path: string, options?: RequestOptions): Promise<T>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

function validateSegment(value: string, label: string): void {
  if (!SEGMENT.test(value) || value === '.' || value === '..') {
    throw new PineconeError('invalid_option', `${label} inválido`);
  }
}

export function normalizeBaseUrl(input: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch (cause) {
    throw new PineconeError('invalid_option', `${label} no es una URL válida`, { cause });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PineconeError('invalid_option', `${label} debe ser http o https`);
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    throw new PineconeError('invalid_option', `${label} no puede llevar userinfo, query ni fragmento`);
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

/** Acepta el `host` que devuelve describe_index o una URL completa (para fakes). */
export function normalizeIndexHost(input: string): string {
  if (input.includes('://')) return normalizeBaseUrl(input, 'indexHost');
  if (input === '' || input.length > 512 || !/^[A-Za-z0-9._:-]+$/.test(input)) {
    throw new PineconeError('invalid_option', 'indexHost inválido');
  }
  return input;
}

export function gatewayBase(auth: Extract<PineconeAuth, { kind: 'gateway' }>): string {
  validateSegment(auth.connectionId, 'connectionId');
  const prefix = auth.dataPrefix === undefined ? '' : `/${auth.dataPrefix.replace(/^\/+|\/+$/g, '')}`;
  const base = auth.baseUrl === undefined
    ? `${SPRITES_GATEWAY_BASE}/pinecone/${auth.connectionId}${prefix}`
    : `${normalizeBaseUrl(auth.baseUrl, 'baseUrl')}${prefix}`;
  return base.replace(/\/+$/, '');
}

export function endpointFor(auth: PineconeAuth, plane: Plane, indexHost: string | null, indexName: string | null = null): Endpoint {
  const version = { 'x-pinecone-api-version': API_VERSION, 'content-type': 'application/json' };
  if (auth.kind === 'gateway') {
    const base = gatewayBase(auth);
    if (plane !== 'data') return { plane, baseUrl: base, mode: 'gateway', headers: version };
    if (indexName === null) throw new PineconeError('invalid_option', 'el gateway necesita el nombre del índice para la plane de datos');
    validateSegment(indexName, 'indexName');
    return { plane, baseUrl: `${base}/indexes/${indexName}`, mode: 'gateway', headers: version };
  }
  if (auth.token === '') throw new PineconeError('invalid_option', 'el token no puede estar vacío');
  const headers = { ...version, 'api-key': auth.token };
  if (plane === 'data') {
    if (indexHost === null) throw new PineconeError('invalid_option', 'se necesita indexHost para la plane de datos');
    if (auth.dataBaseUrl !== undefined) {
      return { plane, baseUrl: normalizeBaseUrl(auth.dataBaseUrl, 'dataBaseUrl'), mode: 'token', headers };
    }
    return { plane, baseUrl: indexHost.includes('://') ? indexHost : `https://${indexHost}`, mode: 'token', headers };
  }
  const override = plane === 'control' ? auth.controlBaseUrl : auth.inferenceBaseUrl;
  const baseUrl = override === undefined ? PINECONE_CONTROL_BASE : normalizeBaseUrl(override, `${plane}BaseUrl`);
  return { plane, baseUrl, mode: 'token', headers };
}

export function normalizePath(path: string): string {
  if (!path.startsWith('/') || path.includes('?') || path.includes('#') || path.includes('\\')) {
    throw new PineconeError('invalid_option', 'la ruta debe empezar por / y no contener ?, # ni \\');
  }
  for (const raw of path.split('/')) {
    if (raw === '..') throw new PineconeError('invalid_option', 'la ruta no puede traversar');
  }
  return path;
}

export function buildUrl(endpoint: Endpoint, path: string, query: RequestOptions['query']): string {
  const route = normalizePath(path);
  const url = `${endpoint.baseUrl}${route}`;
  if (query === undefined || Object.keys(query).length === 0) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, String(value));
  return `${url}?${params.toString()}`;
}

export function serializeBody(body: unknown): string | undefined {
  if (body === undefined) return undefined;
  if (typeof body === 'string') return body;
  return JSON.stringify(body);
}

export function createApiCaller(options: CallerOptions): ApiCaller {
  const transport = options.transport ?? fetchTransport();
  const apiVersion = options.apiVersion ?? API_VERSION;
  let host = options.indexHost === undefined ? null : normalizeIndexHost(options.indexHost);
  let name: string | null = options.indexName ?? null;

  const request = async (plane: Plane, path: string, call: RequestOptions = {}): Promise<HttpResponse> => {
    const endpoint = endpointFor(options.auth, plane, host, name);
    const headers = canonicalHeaders(endpoint.headers);
    // Defensa en profundidad: en gateway nunca se reenvía una credencial.
    if (endpoint.mode === 'gateway' && (headers['authorization'] !== undefined || headers['api-key'] !== undefined)) {
      throw new PineconeError('invalid_option', 'el modo gateway no acepta cabeceras de autenticación');
    }
    headers['x-pinecone-api-version'] = apiVersion;
    if (call.contentType !== undefined) headers['content-type'] = call.contentType;
    const body = serializeBody(call.body);
    const method = call.method ?? (body === undefined ? 'GET' : 'POST');
    const httpRequest: HttpRequest = {
      method,
      url: buildUrl(endpoint, path, call.query),
      headers,
      ...(body === undefined ? {} : { body }),
      ...(call.signal === undefined ? {} : { signal: call.signal }),
    };
    const response = await transport(httpRequest);
    assertStatus(response.status, response.body, `${method} ${plane}`, plane);
    return response;
  };

  return {
    mode: options.auth.kind,
    apiVersion,
    get indexHost(): string | null { return host; },
    get indexName(): string | null { return name; },
    setIndexHost(value: string, indexName?: string): void { host = normalizeIndexHost(value); if (indexName !== undefined) name = indexName; },
    request,
    async json<T>(plane: Plane, path: string, call: RequestOptions = {}): Promise<T> {
      const response = await request(plane, path, call);
      try {
        return JSON.parse(response.body) as T;
      } catch (cause) {
        throw new PineconeError('parse', `respuesta JSON inválida de ${plane}`, {
          cause,
          status: response.status,
          plane,
        });
      }
    },
  };
}
