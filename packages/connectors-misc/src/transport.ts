// Transporte HTTP inyectable compartido por los siete clientes.
//
// Modos de credencial:
//  - `token`: el llamador inyecta el secreto (por ejemplo leyéndolo de un
//    connector en tiempo de ejecución). Nunca se escribe en código ni en logs;
//    los errores sólo incluyen proveedor, método, estado y un detalle acotado.
//  - `gateway`: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    sin cabecera Authorization, según los connectors de Sprites.
//
// Documentación del gateway: https://api.sprites.dev/v1/gateway/list
// Contexto del hackathon: docs/CONTEXTO-HACKSGIVING.md de este repositorio.

import { ConnectorError, type ConnectorErrorCode, type ConnectorProvider } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = {
      method: request.method,
      headers: { ...request.headers },
    };
    if (request.body !== undefined) init.body = request.body;
    if (request.signal !== undefined) init.signal = request.signal;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new ConnectorError('transport', 'fallo de red al contactar al proveedor', {
        cause,
        provider: providerFromUrl(request.url),
      });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

export interface AuthDefaults {
  readonly header?: string;
  readonly scheme?: 'bearer' | 'raw';
}

export type AuthConfig =
  | {
      readonly kind: 'token';
      readonly token: string;
      readonly header?: string;
      readonly scheme?: 'bearer' | 'raw';
    }
  | {
      readonly kind: 'gateway';
      readonly connectionId: string;
    };

export interface ClientConfig {
  readonly provider: ConnectorProvider;
  readonly baseUrl: string;
  readonly auth: AuthConfig;
  readonly transport: HttpTransport;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
}

export interface ClientOptions {
  readonly auth: AuthConfig;
  readonly transport?: HttpTransport;
  readonly baseUrl?: string;
}

export type QueryValue = string | number | boolean | undefined | readonly (string | number)[];

export interface RequestSpec {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, QueryValue>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

const SEGMENT = /^[A-Za-z0-9_.:@-]+$/;

export function withAuthDefaults(auth: AuthConfig, defaults: AuthDefaults): AuthConfig {
  if (auth.kind !== 'token') return auth;
  return {
    kind: 'token',
    token: auth.token,
    header: auth.header ?? defaults.header ?? 'authorization',
    scheme: auth.scheme ?? defaults.scheme ?? 'bearer',
  };
}

export function resolveEndpoint(config: ClientConfig): { baseUrl: string; headers: Record<string, string> } {
  if (config.auth.kind === 'gateway') {
    const id = config.auth.connectionId;
    if (!SEGMENT.test(id)) {
      throw new ConnectorError('invalid_request', 'connectionId inválido', { provider: config.provider });
    }
    return {
      baseUrl: `${SPRITES_GATEWAY_BASE}/${config.provider}/${id}`,
      headers: { accept: 'application/json' },
    };
  }
  if (config.auth.token.length === 0) {
    throw new ConnectorError('invalid_request', 'el token no puede estar vacío', { provider: config.provider });
  }
  let parsed: URL;
  try {
    parsed = new URL(config.baseUrl);
  } catch (cause) {
    throw new ConnectorError('invalid_request', 'baseUrl no es una URL válida', {
      cause,
      provider: config.provider,
    });
  }
  const header = config.auth.header ?? 'authorization';
  const scheme = config.auth.scheme ?? 'bearer';
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    headers: {
      accept: 'application/json',
      [header.toLowerCase()]: scheme === 'bearer' ? `Bearer ${config.auth.token}` : config.auth.token,
      ...config.defaultHeaders,
    },
  };
}

function appendQuery(url: string, query: Readonly<Record<string, QueryValue>> | undefined): string {
  if (query === undefined) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else {
      params.append(key, String(value));
    }
  }
  const encoded = params.toString();
  return encoded.length === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}${encoded}`;
}

// El proveedor puede ecoar la credencial en su mensaje de error. Antes de
// incluir cualquier detalle remoto se enmascara el secreto inyectado y los
 // formatos de token más habituales; nunca se registran ni se devuelven.
export function redactSecrets(text: string, config: ClientConfig): string {
  let result = text;
  const injected = config.auth.kind === 'token' ? config.auth.token : config.auth.connectionId;
  if (injected.length > 0) result = result.split(injected).join('[redactado]');
  result = result.replace(/(Bearer\s+)[^\s,;}"']+/gi, '$1[redactado]');
  result = result.replace(/\b(?:sk-|xox[baprs]-|gh[pousr]_|AKIA)[A-Za-z0-9_-]{8,}/g, '[redactado]');
  return result;
}

function errorDetail(body: string, config: ClientConfig): string {
  if (body.length === 0) return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return '';
  }
  if (typeof parsed !== 'object' || parsed === null) return '';
  const root = parsed as Record<string, unknown>;
  const nested = typeof root['detail'] === 'object' && root['detail'] !== null
    ? (root['detail'] as Record<string, unknown>)
    : {};
  const candidate = root['error'] ?? root['message'] ?? root['msg'] ?? nested['error'] ?? nested['message'];
  if (typeof candidate !== 'string') return '';
  return redactSecrets(candidate, config).replace(/[\r\n\t]+/g, ' ').slice(0, 240);
}

export function errorCodeForStatus(status: number): ConnectorErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status === 400 || status === 405 || status === 406 || status === 415 || status === 422) return 'invalid_request';
  if (status === 408 || status >= 500) return 'remote';
  return 'api_error';
}

// Devuelve la respuesta si fue exitosa; si no, lanza un error tipado. El mensaje
// nunca contiene cabeceras, tokens ni el cuerpo de la petición.
export function assertSuccess(
  response: HttpResponse,
  config: ClientConfig,
  context: string,
): HttpResponse {
  if (response.status >= 200 && response.status < 300) return response;
  const detail = errorDetail(response.body, config);
  const suffix = detail.length === 0 ? '' : ` (${detail})`;
  throw new ConnectorError(errorCodeForStatus(response.status), `${context}: HTTP ${response.status}${suffix}`, {
    status: response.status,
    provider: config.provider,
  });
}

export function readJson(response: HttpResponse, config: ClientConfig, context: string): unknown {
  try {
    return JSON.parse(response.body);
  } catch (cause) {
    throw new ConnectorError('malformed', `${context}: respuesta JSON inválida`, {
      cause,
      status: response.status,
      provider: config.provider,
    });
  }
}

export function readJsonObject(
  response: HttpResponse,
  config: ClientConfig,
  context: string,
): Record<string, unknown> {
  const parsed = readJson(response, config, context);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ConnectorError('malformed', `${context}: se esperaba un objeto JSON`, {
      status: response.status,
      provider: config.provider,
    });
  }
  return parsed as Record<string, unknown>;
}

export function readJsonArray(
  response: HttpResponse,
  config: ClientConfig,
  context: string,
): unknown[] {
  const parsed = readJson(response, config, context);
  if (!Array.isArray(parsed)) {
    throw new ConnectorError('malformed', `${context}: se esperaba un arreglo JSON`, {
      status: response.status,
      provider: config.provider,
    });
  }
  return parsed;
}

// Único punto por el que pasan las peticiones de todos los clientes.
export async function send(config: ClientConfig, spec: RequestSpec): Promise<HttpResponse> {
  if (!spec.path.startsWith('/')) {
    throw new ConnectorError('invalid_request', 'la ruta debe empezar con /', { provider: config.provider });
  }
  const endpoint = resolveEndpoint(config);
  const url = appendQuery(`${endpoint.baseUrl}${spec.path}`, spec.query);
  const headers: Record<string, string> = { ...endpoint.headers, ...config.defaultHeaders, ...spec.headers };
  let body: string | undefined;
  if (spec.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(spec.body);
  }
  const response = await config.transport({
    method: spec.method,
    url,
    headers,
    body,
    signal: spec.signal,
  });
  // Ningún error de API puede escapar como respuesta normal: la comprobación
  // vive en el único punto por el que pasan todas las peticiones.
  return assertSuccess(response, config, `${config.provider} ${spec.method}`);
}

function providerFromUrl(url: string): ConnectorProvider | undefined {
  const providers: readonly ConnectorProvider[] = [
    'exa', 'tavily', 'firecrawl', 'agentmail', 'resend', 'slack', 'github',
  ];
  for (const provider of providers) {
    if (url.includes(`/gateway/${provider}/`)) return provider;
  }
  return undefined;
}

// Serializador de segmentos de ruta: evita que un nombre de repositorio o un
// id de buzón inyecte barras o consultas en la URL.
export function segment(value: string, config: ClientConfig): string {
  if (value.length === 0 || value.includes('/') || value.includes('..')) {
    throw new ConnectorError('invalid_request', 'segmento de ruta inválido', { provider: config.provider });
  }
  return encodeURIComponent(value);
}
