// Descubrimiento de conectores dentro de un Sprite: GET /v1/gateway/list.
// La respuesta indica qué proveedores están listos (gateway_base_url,
// usage_snippet, scopes) y cuáles necesitan configuración (setup_url) o más
// permisos (request_scopes_url). Todo eso se entrega al humano: este módulo no
// crea conectores ni escribe credenciales.
// Documentación oficial: https://docs.fly.io/sprites/concepts/connectors

import { GatewayError } from './errors.ts';
import {
  DEFAULT_TIMEOUT_MS,
  executeRequest,
  gatewayListEndpoint,
  jsonResult,
  type ClientOptions,
  type Endpoint,
} from './transport.ts';

export interface ConnectedConnector {
  readonly provider: string;
  readonly displayName: string | null;
  readonly gatewayBaseUrl: string;
  readonly connectionId: string | null;
  readonly usageSnippet: string | null;
  readonly scopes: string | null;
}

export interface AvailableProvider {
  readonly provider: string;
  readonly displayName: string | null;
  readonly setupUrl: string;
}

export interface ScopeRequest {
  readonly provider: string;
  readonly displayName: string | null;
  readonly requestScopesUrl: string;
}

export interface GatewayList {
  readonly connected: readonly ConnectedConnector[];
  readonly available: readonly AvailableProvider[];
  readonly needsScopes: readonly ScopeRequest[];
}

export interface ListConnectorsOptions extends ClientOptions {
  readonly url?: string;
  readonly signal?: AbortSignal;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return null;
}

function asTextOrArray(value: unknown): string | null {
  const direct = asText(value);
  if (direct !== null) return direct;
  if (Array.isArray(value)) {
    const parts = value.filter((part): part is string => typeof part === 'string' && part.trim() !== '');
    return parts.length === 0 ? null : parts.join(',');
  }
  return null;
}

function pick(item: JsonObject, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = item[key];
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

function connectionFromUrl(urlText: string): { provider: string; connectionId: string | null } | null {
  try {
    const parsed = new URL(urlText);
    const segments = parsed.pathname.split('/').filter((segment) => segment !== '');
    const index = segments.indexOf('gateway');
    const provider = index >= 0 ? segments[index + 1] : undefined;
    if (provider === undefined || provider === '') return null;
    return { provider, connectionId: segments[index + 2] ?? null };
  } catch {
    return null;
  }
}

// Parser defensivo: el endpoint de descubrimiento no está en el OpenAPI
// público, así que se aceptan las claves documentadas y sus variantes en
// camelCase. Un cuerpo sin ninguna lista conocida es un error de parseo, no
// una lista vacía.
export function parseGatewayList(payload: unknown): GatewayList {
  if (!isObject(payload)) throw new GatewayError('parse', 'respuesta de /v1/gateway/list no es un objeto');
  const knownKeys = ['connections', 'providers', 'available', 'available_providers'] as const;
  const hasKnownKey = knownKeys.some((key) => Object.hasOwn(payload, key));
  if (!hasKnownKey) throw new GatewayError('parse', 'respuesta sin listas de conectores conocidas');

  const connected = new Map<string, ConnectedConnector>();
  const available = new Map<string, AvailableProvider>();
  const needsScopes = new Map<string, ScopeRequest>();

  for (const key of knownKeys) {
    if (!Object.hasOwn(payload, key)) continue;
    const items = payload[key];
    if (!Array.isArray(items)) throw new GatewayError('parse', `la clave ${key} no es una lista`);
    for (const raw of items) {
      if (!isObject(raw)) throw new GatewayError('parse', `item de ${key} no es un objeto`);
      const providerFromUrl = connectionFromUrl(asText(pick(raw, 'gateway_base_url', 'gatewayBaseUrl')) ?? '');
      const provider = providerFromUrl?.provider
        ?? asText(pick(raw, 'provider', 'provider_key', 'name'))
        ?? asText(pick(raw, 'display_name', 'displayName'));
      if (provider === undefined || provider === null) {
        throw new GatewayError('parse', `item de ${key} sin proveedor identificable`);
      }
      const displayName = asText(pick(raw, 'display_name', 'displayName', 'name'));
      const gatewayBaseUrl = asText(pick(raw, 'gateway_base_url', 'gatewayBaseUrl'));

      if (gatewayBaseUrl !== null) {
        if (connected.has(provider)) continue;
        connected.set(provider, {
          provider,
          displayName,
          gatewayBaseUrl,
          connectionId: asText(pick(raw, 'connection_id', 'connectionId', 'id')) ?? providerFromUrl?.connectionId ?? null,
          usageSnippet: asText(pick(raw, 'usage_snippet', 'usageSnippet')),
          scopes: asTextOrArray(pick(raw, 'scopes')),
        });
        continue;
      }

      const requestScopesUrl = asText(pick(raw, 'request_scopes_url', 'requestScopesUrl'));
      if (requestScopesUrl !== null && !connected.has(provider) && !needsScopes.has(provider)) {
        needsScopes.set(provider, { provider, displayName, requestScopesUrl });
        continue;
      }

      const setupUrl = asText(pick(raw, 'setup_url', 'setupUrl'));
      if (setupUrl !== null && !connected.has(provider) && !needsScopes.has(provider) && !available.has(provider)) {
        available.set(provider, { provider, displayName, setupUrl });
      }
    }
  }

  return {
    connected: [...connected.values()],
    available: [...available.values()],
    needsScopes: [...needsScopes.values()],
  };
}

function endpointFor(url: string): { endpoint: Endpoint; route: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new GatewayError('invalid', 'url del listado no es válida', { cause });
  }
  const path = parsed.pathname;
  const slash = path.lastIndexOf('/');
  if (slash < 0) throw new GatewayError('invalid', 'url del listado sin ruta');
  return {
    endpoint: {
      provider: 'gateway',
      baseUrl: `${parsed.origin}${path.slice(0, slash)}`,
      mode: 'gateway',
      headers: { 'content-type': 'application/json' },
    },
    route: path.slice(slash),
  };
}

export async function listConnectors(options: ListConnectorsOptions = {}): Promise<GatewayList> {
  const { endpoint, route } = options.url === undefined
    ? { endpoint: gatewayListEndpoint(), route: '/list' }
    : endpointFor(options.url);
  const result = await executeRequest(endpoint, route, {
    ...options,
    method: 'GET',
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
  return parseGatewayList(jsonResult<unknown>(result));
}

export function findConnector(list: GatewayList, provider: string): ConnectedConnector | null {
  return list.connected.find((connector) => connector.provider === provider) ?? null;
}

export interface PermissionRequest {
  readonly kind: 'setup' | 'scopes';
  readonly provider: string;
  readonly displayName: string | null;
  readonly url: string;
  readonly message: string;
}

// Si el proveedor no está listo, devuelve la URL que el humano debe abrir.
// Un 403 del gateway no se disfraza de "sin permiso": el transporte lanza un
// error tipado y el llamador decide cuándo pedir esta intervención.
export function permissionFor(list: GatewayList, provider: string): PermissionRequest | null {
  if (findConnector(list, provider) !== null) return null;
  const scopes = list.needsScopes.find((item) => item.provider === provider);
  if (scopes !== undefined) {
    return {
      kind: 'scopes',
      provider,
      displayName: scopes.displayName,
      url: scopes.requestScopesUrl,
      message: `El conector ${provider} existe pero le faltan permisos. Pedile al humano que abra: ${scopes.requestScopesUrl}`,
    };
  }
  const setup = list.available.find((item) => item.provider === provider);
  if (setup !== undefined) {
    return {
      kind: 'setup',
      provider,
      displayName: setup.displayName,
      url: setup.setupUrl,
      message: `El conector ${provider} no está configurado. Pedile al humano que abra y complete: ${setup.setupUrl}`,
    };
  }
  return null;
}
