// Cliente fino para Firecrawl v2: `/scrape` y `/crawl`.
// Documentación oficial: https://docs.firecrawl.dev/api-reference/endpoint/scrape
//                        https://docs.firecrawl.dev/api-reference/endpoint/crawl-post
// Especificación OpenAPI: https://docs.firecrawl.dev/llms.txt
// Un `success: false` del proveedor se convierte en error tipado, nunca en
// resultado vacío.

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

export type FirecrawlFormat =
  | 'markdown'
  | 'html'
  | 'rawHtml'
  | 'links'
  | 'summary'
  | { readonly type: 'json'; readonly schema?: Record<string, unknown>; readonly prompt?: string }
  | { readonly type: 'question'; readonly question: string }
  | { readonly type: 'highlights'; readonly query: string };

export interface FirecrawlScrapeRequest {
  readonly url: string;
  readonly formats?: readonly FirecrawlFormat[];
  readonly onlyMainContent?: boolean;
  readonly includeTags?: readonly string[];
  readonly excludeTags?: readonly string[];
  readonly maxAge?: number;
  readonly waitFor?: number;
  readonly timeout?: number;
  readonly mobile?: boolean;
  readonly skipTlsVerification?: boolean;
  readonly blockAds?: boolean;
  readonly removeBase64Images?: boolean;
  readonly zeroDataRetention?: boolean;
}

export interface FirecrawlScrapeResult {
  readonly markdown?: string;
  readonly html?: string;
  readonly rawHtml?: string;
  readonly summary?: string;
  readonly answer?: string;
  readonly highlights?: string;
  readonly links: readonly string[];
  readonly title?: string;
  readonly description?: string;
  readonly language?: string;
  readonly sourceUrl?: string;
  readonly statusCode?: number;
}

export interface FirecrawlCrawlRequest {
  readonly url: string;
  readonly limit?: number;
  readonly includePaths?: readonly string[];
  readonly excludePaths?: readonly string[];
  readonly maxDiscoveryDepth?: number;
  readonly sitemap?: 'skip' | 'include' | 'only';
  readonly ignoreQueryParameters?: boolean;
  readonly crawlEntireDomain?: boolean;
  readonly allowExternalLinks?: boolean;
  readonly allowSubdomains?: boolean;
  readonly delay?: number;
  readonly maxConcurrency?: number;
  readonly scrapeOptions?: Omit<FirecrawlScrapeRequest, 'url'>;
  readonly zeroDataRetention?: boolean;
}

export interface FirecrawlCrawlJob {
  readonly id: string;
  readonly url: string;
  readonly success: boolean;
}

export type FirecrawlClientOptions = ClientOptions;

function configOf(options: FirecrawlClientOptions): ClientConfig {
  return {
    provider: 'firecrawl',
    baseUrl: options.baseUrl ?? 'https://api.firecrawl.dev/v2',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function assertProviderSuccess(root: Record<string, unknown>, config: ClientConfig, context: string): void {
  if (root['success'] === true) return;
  const detail = optString(root, 'error') ?? optString(root, 'code') ?? 'respuesta sin success=true';
  throw new ConnectorError('api_error', `${context}: ${redactSecrets(detail, config)}`, { provider: config.provider });
}

function mapScrapeResult(raw: unknown, config: ClientConfig): FirecrawlScrapeResult {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'firecrawl: data inesperado', { provider: config.provider });
  }
  const metadata = asObject(object['metadata']);
  return {
    markdown: optString(object, 'markdown'),
    html: optString(object, 'html'),
    rawHtml: optString(object, 'rawHtml'),
    summary: optString(object, 'summary'),
    answer: optString(object, 'answer'),
    highlights: optString(object, 'highlights'),
    links: optStringArray(object, 'links') ?? [],
    title: metadata === null ? undefined : optString(metadata, 'title'),
    description: metadata === null ? undefined : optString(metadata, 'description'),
    language: metadata === null ? undefined : optString(metadata, 'language'),
    sourceUrl: metadata === null ? undefined : optString(metadata, 'sourceURL'),
    statusCode: metadata === null ? undefined : optNumber(metadata, 'statusCode'),
  };
}

export class FirecrawlClient {
  readonly #config: ClientConfig;

  constructor(options: FirecrawlClientOptions) {
    this.#config = configOf(options);
  }

  async scrape(request: FirecrawlScrapeRequest, signal?: AbortSignal): Promise<FirecrawlScrapeResult> {
    if (request.url.length === 0) {
      throw new ConnectorError('invalid_request', 'firecrawl scrape: url vacía', { provider: 'firecrawl' });
    }
    const body: Record<string, unknown> = { url: request.url };
    if (request.formats !== undefined) body['formats'] = [...request.formats];
    if (request.onlyMainContent !== undefined) body['onlyMainContent'] = request.onlyMainContent;
    if (request.includeTags !== undefined) body['includeTags'] = [...request.includeTags];
    if (request.excludeTags !== undefined) body['excludeTags'] = [...request.excludeTags];
    if (request.maxAge !== undefined) body['maxAge'] = request.maxAge;
    if (request.waitFor !== undefined) body['waitFor'] = request.waitFor;
    if (request.timeout !== undefined) body['timeout'] = request.timeout;
    if (request.mobile !== undefined) body['mobile'] = request.mobile;
    if (request.skipTlsVerification !== undefined) body['skipTlsVerification'] = request.skipTlsVerification;
    if (request.blockAds !== undefined) body['blockAds'] = request.blockAds;
    if (request.removeBase64Images !== undefined) body['removeBase64Images'] = request.removeBase64Images;
    if (request.zeroDataRetention !== undefined) body['zeroDataRetention'] = request.zeroDataRetention;

    const response = await send(this.#config, { method: 'POST', path: '/scrape', body, signal });
    assertSuccess(response, this.#config, 'firecrawl scrape');
    const root = readJsonObject(response, this.#config, 'firecrawl scrape');
    assertProviderSuccess(root, this.#config, 'firecrawl scrape');
    if (root['data'] === undefined) {
      throw new ConnectorError('malformed', 'firecrawl scrape: falta data', { provider: 'firecrawl' });
    }
    return mapScrapeResult(root['data'], this.#config);
  }

  async crawl(request: FirecrawlCrawlRequest, signal?: AbortSignal): Promise<FirecrawlCrawlJob> {
    if (request.url.length === 0) {
      throw new ConnectorError('invalid_request', 'firecrawl crawl: url vacía', { provider: 'firecrawl' });
    }
    const body: Record<string, unknown> = { url: request.url };
    if (request.limit !== undefined) body['limit'] = request.limit;
    if (request.includePaths !== undefined) body['includePaths'] = [...request.includePaths];
    if (request.excludePaths !== undefined) body['excludePaths'] = [...request.excludePaths];
    if (request.maxDiscoveryDepth !== undefined) body['maxDiscoveryDepth'] = request.maxDiscoveryDepth;
    if (request.sitemap !== undefined) body['sitemap'] = request.sitemap;
    if (request.ignoreQueryParameters !== undefined) body['ignoreQueryParameters'] = request.ignoreQueryParameters;
    if (request.crawlEntireDomain !== undefined) body['crawlEntireDomain'] = request.crawlEntireDomain;
    if (request.allowExternalLinks !== undefined) body['allowExternalLinks'] = request.allowExternalLinks;
    if (request.allowSubdomains !== undefined) body['allowSubdomains'] = request.allowSubdomains;
    if (request.delay !== undefined) body['delay'] = request.delay;
    if (request.maxConcurrency !== undefined) body['maxConcurrency'] = request.maxConcurrency;
    if (request.scrapeOptions !== undefined) body['scrapeOptions'] = { ...request.scrapeOptions };
    if (request.zeroDataRetention !== undefined) body['zeroDataRetention'] = request.zeroDataRetention;

    const response = await send(this.#config, { method: 'POST', path: '/crawl', body, signal });
    assertSuccess(response, this.#config, 'firecrawl crawl');
    const root = readJsonObject(response, this.#config, 'firecrawl crawl');
    assertProviderSuccess(root, this.#config, 'firecrawl crawl');
    const id = optString(root, 'id');
    const url = optString(root, 'url');
    if (id === undefined || url === undefined) {
      throw new ConnectorError('malformed', 'firecrawl crawl: respuesta sin id/url', { provider: 'firecrawl' });
    }
    return { id, url, success: true };
  }
}
