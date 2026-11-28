// Cliente fino para la API de Exa: `/search` y `/contents`.
// Documentación oficial: https://docs.exa.ai/reference/search
//                        https://docs.exa.ai/reference/contents
// Especificación OpenAPI (fuente de verdad): https://exa.ai/docs/exa-spec.yaml
// La credencial se inyecta en `auth`; nunca se guarda ni se imprime.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonObject,
  redactSecrets,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
} from './transport.ts';
import { asObject, optNumber, optString, optStringArray } from './values.ts';

export type ExaSearchType =
  | 'auto'
  | 'lite'
  | 'deep-lite'
  | 'deep'
  | 'instant'
  | 'fast'
  | 'deep-reasoning';

export interface ExaContentsOptions {
  readonly text?: boolean | { readonly maxCharacters?: number };
  readonly highlights?: boolean | { readonly query?: string; readonly maxCharacters?: number };
  readonly summary?: boolean | { readonly query?: string };
  readonly extras?: { readonly links?: number; readonly imageLinks?: number };
}

export interface ExaSearchRequest {
  readonly query: string;
  readonly type?: ExaSearchType;
  readonly numResults?: number;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  readonly startPublishedDate?: string;
  readonly endPublishedDate?: string;
  readonly category?: string;
  readonly userLocation?: string;
  readonly contents?: ExaContentsOptions;
}

export interface ExaGetContentsRequest {
  readonly ids: readonly string[];
  readonly text?: boolean | { readonly maxCharacters?: number };
  readonly highlights?: boolean | { readonly query?: string; readonly maxCharacters?: number };
  readonly summary?: boolean | { readonly query?: string };
  readonly maxAgeHours?: number;
  readonly subpages?: number;
  readonly subpageTarget?: readonly string[];
}

export interface ExaResult {
  readonly id: string;
  readonly url?: string;
  readonly title?: string;
  readonly publishedDate?: string;
  readonly author?: string;
  readonly score?: number;
  readonly text?: string;
  readonly highlights?: readonly string[];
  readonly summary?: string;
}

export interface ExaStatus {
  readonly id: string;
  readonly status: string;
  readonly source?: string;
}

export interface ExaResponse {
  readonly requestId?: string;
  readonly results: readonly ExaResult[];
  readonly statuses?: readonly ExaStatus[];
  readonly costDollars?: number;
  readonly searchTime?: number;
}

export type ExaClientOptions = ClientOptions;

function configOf(options: ExaClientOptions): ClientConfig {
  return {
    provider: 'exa',
    baseUrl: options.baseUrl ?? 'https://api.exa.ai',
    auth: withAuthDefaults(options.auth, { header: 'x-api-key', scheme: 'raw' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function mapResult(raw: unknown, config: ClientConfig): ExaResult {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'exa: resultado inesperado', { provider: config.provider });
  }
  const id = optString(object, 'id');
  if (id === undefined) {
    throw new ConnectorError('malformed', 'exa: resultado sin id', { provider: config.provider });
  }
  return {
    id,
    url: optString(object, 'url'),
    title: optString(object, 'title'),
    publishedDate: optString(object, 'publishedDate'),
    author: optString(object, 'author'),
    score: optNumber(object, 'score'),
    text: optString(object, 'text'),
    highlights: optStringArray(object, 'highlights'),
    summary: optString(object, 'summary'),
  };
}

function parseResponse(body: string, config: ClientConfig, context: string): ExaResponse {
  const response = { status: 200, body };
  const root = readJsonObject(response, config, context);
  const rawResults = root['results'];
  if (!Array.isArray(rawResults)) {
    throw new ConnectorError('malformed', `${context}: falta la lista results`, { provider: config.provider });
  }
  const statuses: ExaStatus[] = [];
  const rawStatuses = root['statuses'];
  if (Array.isArray(rawStatuses)) {
    for (const raw of rawStatuses) {
      const object = asObject(raw);
      const id = object === null ? undefined : optString(object, 'id');
      const status = object === null ? undefined : optString(object, 'status');
      if (id === undefined || status === undefined) {
        throw new ConnectorError('malformed', `${context}: estado inesperado`, { provider: config.provider });
      }
      if (status !== 'success') {
        const error = object === null ? undefined : optString(object, 'error');
        const safeError = error === undefined ? '' : ` (${redactSecrets(error, config)})`;
        throw new ConnectorError('api_error', `exa contents: ${id} devolvió ${status}${safeError}`, {
          provider: config.provider,
        });
      }
      statuses.push({ id, status, source: object === null ? undefined : optString(object, 'source') });
    }
  }
  const cost = asObject(root['costDollars']);
  return {
    requestId: optString(root, 'requestId'),
    results: rawResults.map((raw) => mapResult(raw, config)),
    statuses: statuses.length === 0 ? undefined : statuses,
    costDollars: cost === null ? undefined : optNumber(cost, 'total'),
    searchTime: optNumber(root, 'searchTime'),
  };
}

export class ExaClient {
  readonly #config: ClientConfig;

  constructor(options: ExaClientOptions) {
    this.#config = configOf(options);
  }

  async search(request: ExaSearchRequest, signal?: AbortSignal): Promise<ExaResponse> {
    if (request.query.length === 0) {
      throw new ConnectorError('invalid_request', 'exa search: query vacía', { provider: 'exa' });
    }
    if (request.numResults !== undefined && (request.numResults < 1 || request.numResults > 100)) {
      throw new ConnectorError('invalid_request', 'exa search: numResults debe estar entre 1 y 100', {
        provider: 'exa',
      });
    }
    const body: Record<string, unknown> = { query: request.query };
    if (request.type !== undefined) body['type'] = request.type;
    if (request.numResults !== undefined) body['numResults'] = request.numResults;
    if (request.includeDomains !== undefined) body['includeDomains'] = [...request.includeDomains];
    if (request.excludeDomains !== undefined) body['excludeDomains'] = [...request.excludeDomains];
    if (request.startPublishedDate !== undefined) body['startPublishedDate'] = request.startPublishedDate;
    if (request.endPublishedDate !== undefined) body['endPublishedDate'] = request.endPublishedDate;
    if (request.category !== undefined) body['category'] = request.category;
    if (request.userLocation !== undefined) body['userLocation'] = request.userLocation;
    if (request.contents !== undefined) body['contents'] = { ...request.contents };
    const response = await send(this.#config, { method: 'POST', path: '/search', body, signal });
    assertSuccess(response, this.#config, 'exa search');
    return parseResponse(response.body, this.#config, 'exa search');
  }

  async getContents(request: ExaGetContentsRequest, signal?: AbortSignal): Promise<ExaResponse> {
    if (request.ids.length === 0) {
      throw new ConnectorError('invalid_request', 'exa contents: ids vacío', { provider: 'exa' });
    }
    const body: Record<string, unknown> = { ids: [...request.ids] };
    if (request.text !== undefined) body['text'] = request.text;
    if (request.highlights !== undefined) body['highlights'] = request.highlights;
    if (request.summary !== undefined) body['summary'] = request.summary;
    if (request.maxAgeHours !== undefined) body['maxAgeHours'] = request.maxAgeHours;
    if (request.subpages !== undefined) body['subpages'] = request.subpages;
    if (request.subpageTarget !== undefined) body['subpageTarget'] = [...request.subpageTarget];
    const response = await send(this.#config, { method: 'POST', path: '/contents', body, signal });
    assertSuccess(response, this.#config, 'exa contents');
    return parseResponse(response.body, this.#config, 'exa contents');
  }
}
