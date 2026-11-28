// Cliente fino para el endpoint `/search` de Tavily.
// Documentación oficial: https://docs.tavily.com/documentation/api-reference/endpoint/search
// Especificación OpenAPI: https://docs.tavily.com/llms.txt
// La API usa claves snake_case; la interfaz expone nombres camelCase y los
// traduce en un único lugar.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonObject,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
} from './transport.ts';
import { asObject, optNumber, optString, optStringArray } from './values.ts';

export type TavilySearchDepth = 'advanced' | 'basic' | 'fast' | 'ultra-fast';
export type TavilyTopic = 'general' | 'news' | 'finance';
export type TavilyTimeRange = 'day' | 'week' | 'month' | 'year' | 'd' | 'w' | 'm' | 'y';
export type TavilyAnswerMode = boolean | 'basic' | 'advanced';
export type TavilyRawContentMode = boolean | 'markdown' | 'text';

export interface TavilySearchRequest {
  readonly query: string;
  readonly searchDepth?: TavilySearchDepth;
  readonly maxResults?: number;
  readonly topic?: TavilyTopic;
  readonly timeRange?: TavilyTimeRange;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly includeAnswer?: TavilyAnswerMode;
  readonly includeRawContent?: TavilyRawContentMode;
  readonly includeImages?: boolean;
  readonly includeFavicon?: boolean;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  readonly country?: string;
  readonly language?: string;
  readonly safeSearch?: boolean;
  readonly includeUsage?: boolean;
}

export interface TavilyResult {
  readonly title: string;
  readonly url: string;
  readonly content: string;
  readonly score?: number;
  readonly rawContent?: string;
  readonly publishedDate?: string;
  readonly favicon?: string;
}

export interface TavilySearchResponse {
  readonly query: string;
  readonly results: readonly TavilyResult[];
  readonly answer?: string;
  readonly responseTime?: number;
  readonly usage?: Readonly<Record<string, number>>;
  readonly requestId?: string;
}

export type TavilyClientOptions = ClientOptions;

function configOf(options: TavilyClientOptions): ClientConfig {
  return {
    provider: 'tavily',
    baseUrl: options.baseUrl ?? 'https://api.tavily.com',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function mapResult(raw: unknown, config: ClientConfig): TavilyResult {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'tavily: resultado inesperado', { provider: config.provider });
  }
  const title = optString(object, 'title');
  const url = optString(object, 'url');
  const content = optString(object, 'content');
  if (title === undefined || url === undefined || content === undefined) {
    throw new ConnectorError('malformed', 'tavily: resultado incompleto', { provider: config.provider });
  }
  return {
    title,
    url,
    content,
    score: optNumber(object, 'score'),
    rawContent: optString(object, 'raw_content') ?? optString(object, 'rawContent'),
    publishedDate: optString(object, 'published_date') ?? optString(object, 'publishedDate'),
    favicon: optString(object, 'favicon'),
  };
}

export class TavilyClient {
  readonly #config: ClientConfig;

  constructor(options: TavilyClientOptions) {
    this.#config = configOf(options);
  }

  async search(request: TavilySearchRequest, signal?: AbortSignal): Promise<TavilySearchResponse> {
    if (request.query.length === 0) {
      throw new ConnectorError('invalid_request', 'tavily: query vacía', { provider: 'tavily' });
    }
    if (request.maxResults !== undefined && (request.maxResults < 0 || request.maxResults > 20)) {
      throw new ConnectorError('invalid_request', 'tavily: maxResults debe estar entre 0 y 20', {
        provider: 'tavily',
      });
    }
    const body: Record<string, unknown> = { query: request.query };
    if (request.searchDepth !== undefined) body['search_depth'] = request.searchDepth;
    if (request.maxResults !== undefined) body['max_results'] = request.maxResults;
    if (request.topic !== undefined) body['topic'] = request.topic;
    if (request.timeRange !== undefined) body['time_range'] = request.timeRange;
    if (request.startDate !== undefined) body['start_date'] = request.startDate;
    if (request.endDate !== undefined) body['end_date'] = request.endDate;
    if (request.includeAnswer !== undefined) body['include_answer'] = request.includeAnswer;
    if (request.includeRawContent !== undefined) body['include_raw_content'] = request.includeRawContent;
    if (request.includeImages !== undefined) body['include_images'] = request.includeImages;
    if (request.includeFavicon !== undefined) body['include_favicon'] = request.includeFavicon;
    if (request.includeDomains !== undefined) body['include_domains'] = [...request.includeDomains];
    if (request.excludeDomains !== undefined) body['exclude_domains'] = [...request.excludeDomains];
    if (request.country !== undefined) body['country'] = request.country;
    if (request.language !== undefined) body['language'] = request.language;
    if (request.safeSearch !== undefined) body['safe_search'] = request.safeSearch;
    if (request.includeUsage !== undefined) body['include_usage'] = request.includeUsage;

    const response = await send(this.#config, { method: 'POST', path: '/search', body, signal });
    assertSuccess(response, this.#config, 'tavily search');
    const root = readJsonObject(response, this.#config, 'tavily search');
    const rawResults = root['results'];
    if (!Array.isArray(rawResults)) {
      throw new ConnectorError('malformed', 'tavily search: falta la lista results', { provider: 'tavily' });
    }
    const query = optString(root, 'query');
    if (query === undefined) {
      throw new ConnectorError('malformed', 'tavily search: falta query', { provider: 'tavily' });
    }
    const usage = asObject(root['usage']);
    const usageNumbers: Record<string, number> = {};
    if (usage !== null) {
      for (const [key, value] of Object.entries(usage)) {
        if (typeof value === 'number' && Number.isFinite(value)) usageNumbers[key] = value;
      }
    }
    return {
      query,
      results: rawResults.map((raw) => mapResult(raw, this.#config)),
      answer: optString(root, 'answer'),
      responseTime: optNumber(root, 'response_time') ?? optNumber(root, 'responseTime'),
      usage: Object.keys(usageNumbers).length === 0 ? undefined : usageNumbers,
      requestId: optString(root, 'request_id') ?? optString(root, 'requestId'),
    };
  }
}
