// Transporte HTTP inyectable y registro de bases URLs de los proveedores System One.
// Dos modos de autenticación:
//  - token directo: Authorization Bearer contra la base URL del proveedor (solo local).
//  - gateway de Sprites: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    sin cabecera Authorization; la credencial nunca sale del gateway.
// Docs:
//  - https://docs.typesafe.ai/api/system-one.md (POST /v1/systemone)
//  - https://docs.typesafe.ai/api/list-models.md (GET /v1/models)
//  - https://docs.typesafe.ai/api/errors.md (416 no aplica; 400/401/413/422/429/529)
//  - https://openrouter.ai/docs/guides/community/typesafe-sdk.md (base https://openrouter.ai/api)
//  - https://docs.ollama.com/api/systemone.md (POST /v1/systemone en ollama.com)
//  - https://docs.ollama.com/capabilities/decision.md
//  - https://api.sprites.dev/v1/gateway (connectors de Sprites)

import { isJevError, JevError } from './errors.ts';
import type { EndpointInfo } from './types.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export type KnownProvider = 'typesafe' | 'openrouter' | 'ollama' | 'gemini';

// Base URL registrada por proveedor. `modelsPath: null` significa que el proveedor
// no expone la forma { models: [{ name, description, release_date }] } de TypeSafe.
export const JEV_ENDPOINTS: Readonly<Record<KnownProvider, EndpointInfo>> = {
  typesafe: {
    provider: 'typesafe',
    baseUrl: 'https://api.typesafe.ai',
    systemOnePath: '/v1/systemone',
    modelsPath: '/v1/models',
    gatewaySystemOnePath: '/v1/systemone',
    gatewayModelsPath: '/v1/models',
  },
  openrouter: {
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api',
    systemOnePath: '/v1/systemone',
    modelsPath: '/v1/models',
    // El conector openrouter del gateway apunta ya a https://openrouter.ai/api:
    // /v1/models → 200 y /api/v1/models → 404 (comprobado el 28 nov 2026).
    gatewaySystemOnePath: '/v1/systemone',
    gatewayModelsPath: '/v1/models',
  },
  ollama: {
    provider: 'ollama',
    baseUrl: 'https://ollama.com',
    systemOnePath: '/v1/systemone',
    modelsPath: null,
    gatewaySystemOnePath: '/v1/systemone',
    gatewayModelsPath: null,
  },
  gemini: {
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    systemOnePath: '/v1beta/decisions',
    modelsPath: null,
    gatewaySystemOnePath: '/v1beta/decisions',
    gatewayModelsPath: null,
  },
};

export type JevAuth =
  | { readonly kind: 'token'; readonly token: string }
  | { readonly kind: 'gateway'; readonly connectionId: string };

export interface HttpRequest {
  readonly method: 'GET' | 'POST';
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request) => {
    let response: Response;
    try {
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: { ...request.headers },
        body: request.body,
      });
    } catch (cause) {
      throw new JevError('transport', `fallo de red con ${safeHost(request.url.toString())}`, { cause });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  };
}

const SEGMENT = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

function overrideOrBase(provider: string, overrides: Partial<EndpointInfo> | undefined, field: keyof EndpointInfo): string | null {
  const value = overrides?.[field];
  if (value !== undefined) return value;
  const known = JEV_ENDPOINTS[provider as KnownProvider];
  return known === undefined ? null : known[field];
}

// Resuelve la base URL y las rutas. En modo gateway la base URL pasa a ser el
// prefijo del connector; en modo directo se conserva la del proveedor.
export function resolveEndpoint(
  provider: string,
  auth: JevAuth,
  overrides: Partial<EndpointInfo> = {},
): EndpointInfo {
  if (!SEGMENT.test(provider)) throw new JevError('invalid_option', 'proveedor inválido');
  const known = JEV_ENDPOINTS[provider as KnownProvider];
  const systemOnePath = overrideOrBase(provider, overrides, 'systemOnePath');
  const gatewaySystemOnePath = overrideOrBase(provider, overrides, 'gatewaySystemOnePath');
  if (systemOnePath === null || gatewaySystemOnePath === null) {
    throw new JevError('invalid_option', `proveedor ${provider} sin rutas registradas; pase systemOnePath y gatewaySystemOnePath`);
  }
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) throw new JevError('invalid_option', 'connectionId inválido');
    return {
      provider,
      baseUrl: `${SPRITES_GATEWAY_BASE}/${provider}/${auth.connectionId}`,
      systemOnePath,
      modelsPath: overrideOrBase(provider, overrides, 'modelsPath'),
      gatewaySystemOnePath,
      gatewayModelsPath: overrideOrBase(provider, overrides, 'gatewayModelsPath'),
    };
  }
  if (auth.token.length === 0) throw new JevError('invalid_option', 'el token no puede estar vacío');
  const customBase = overrides.baseUrl ?? known?.baseUrl;
  if (customBase === undefined) throw new JevError('invalid_option', `proveedor ${provider} sin base URL registrada`);
  let parsed: URL;
  try {
    parsed = new URL(customBase);
  } catch (cause) {
    throw new JevError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new JevError('invalid_option', 'baseUrl debe ser http o https');
  }
  return {
    provider,
    baseUrl: parsed.href.replace(/\/+$/, ''),
    systemOnePath,
    modelsPath: overrideOrBase(provider, overrides, 'modelsPath'),
    gatewaySystemOnePath,
    gatewayModelsPath: overrideOrBase(provider, overrides, 'gatewayModelsPath'),
  };
}

export type EndpointKind = 'systemOne' | 'models';

// La ruta cambia según el modo: tras el gateway va el path completo del proveedor
// (en OpenRouter el conector ya incluye /api, así que va /v1/systemone); en directo va tras la base URL.
export function endpointUrl(endpoint: EndpointInfo, auth: JevAuth, kind: EndpointKind): string {
  const path = auth.kind === 'gateway'
    ? (kind === 'systemOne' ? endpoint.gatewaySystemOnePath : endpoint.gatewayModelsPath)
    : (kind === 'systemOne' ? endpoint.systemOnePath : endpoint.modelsPath);
  if (path === null) throw new JevError('unsupported', `${endpoint.provider} no expone ${kind}`);
  return `${endpoint.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export function authHeaders(auth: JevAuth): Readonly<Record<string, string>> {
  if (auth.kind === 'gateway') return { 'content-type': 'application/json' };
  return { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' };
}

export function assertStatus(response: HttpResponse, context: string): void {
  if (response.status >= 200 && response.status < 300) return;
  throw new JevError('http', `${context}: HTTP ${response.status}`, { status: response.status });
}

export function parseJson(body: string, context: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (cause) {
    throw new JevError('invalid_response', `${context}: JSON inválido`, { cause });
  }
}

export function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}

export interface JsonRequestOptions {
  readonly method: 'GET' | 'POST';
  readonly kind: EndpointKind;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

// único punto de composición HTTP: ambos clientes comparten URL, mapeo de errores
//y parseo. Ningún mensaje incluye cabeceras ni credenciales.
export async function requestJson(
  endpoint: EndpointInfo,
  auth: JevAuth,
  transport: HttpTransport,
  options: JsonRequestOptions,
): Promise<unknown> {
  const url = endpointUrl(endpoint, auth, options.kind);
  let response: HttpResponse;
  try {
    response = await transport({
      method: options.method,
      url: new URL(url),
      headers: { ...options.headers },
      ...(options.body === undefined ? {} : { body: options.body }),
    });
  } catch (error) {
    if (isJevError(error)) throw error;
    throw new JevError('transport', `fallo de transporte en ${endpoint.provider}`, { cause: error });
  }
  assertStatus(response, `${endpoint.provider} ${options.kind}`);
  return parseJson(response.body, `${endpoint.provider} ${options.kind}`);
}
