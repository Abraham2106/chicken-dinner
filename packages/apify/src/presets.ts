// Preset de input para el Actor oficial website-content-crawler, con tope de
// páginas obligatorio. El Actor por defecto usa 9999999 (efectivamente
// ilimitado), así que el preset fija maxCrawlPages y maxResults al mismo tope.
// Referencias oficiales:
//   https://apify.com/apify/website-content-crawler
//   https://apify.com/apify/website-content-crawler/input-schema

import { ApifyError } from './errors.ts';

export const WEBSITE_CONTENT_CRAWLER_ACTOR = 'apify/website-content-crawler';
export const CRAWLER_PAGE_CAP_DEFAULT = 25;
export const CRAWLER_PAGE_CAP_MAX = 1000;
export const CRAWLER_DEPTH_DEFAULT = 2;
export const CRAWLER_DEPTH_MAX = 50;

// Valores que acepta el Actor (respuesta 400 real del 29 nov 2026); 'cheerio' es el crawler HTTP barato.
export type CrawlerType = 'playwright:adaptive' | 'playwright:firefox' | 'playwright:chrome' | 'cheerio' | 'jsdom';

export interface WebsiteContentCrawlerInput {
  readonly startUrls: ReadonlyArray<{ readonly url: string }>;
  readonly maxCrawlPages: number;
  readonly maxCrawlDepth: number;
  readonly maxResults: number;
  readonly crawlerType: CrawlerType;
  readonly saveMarkdown: boolean;
  readonly respectRobotsTxtFile: boolean;
  readonly proxyConfiguration: { readonly useApifyProxy: boolean };
  readonly includeUrlGlobs?: readonly string[];
  readonly excludeUrlGlobs?: readonly string[];
  readonly maxConcurrency?: number;
  readonly useSitemaps?: boolean;
}

export interface WebsiteContentCrawlerOptions {
  readonly maxCrawlPages?: number;
  readonly maxCrawlDepth?: number;
  readonly crawlerType?: CrawlerType;
  readonly includeUrlGlobs?: readonly string[];
  readonly excludeUrlGlobs?: readonly string[];
  readonly maxConcurrency?: number;
  readonly saveMarkdown?: boolean;
  readonly respectRobotsTxtFile?: boolean;
  readonly useApifyProxy?: boolean;
  readonly useSitemaps?: boolean;
}

const CRAWLER_TYPES: readonly CrawlerType[] = ['playwright:adaptive', 'playwright:firefox', 'playwright:chrome', 'cheerio', 'jsdom'];

function invalid(message: string): never {
  throw new ApifyError('invalid_input', message);
}

function normalizeStartUrls(value: string | readonly string[]): Array<{ url: string }> {
  const values = typeof value === 'string' ? [value] : value;
  if (values.length === 0) invalid('startUrls debe contener al menos una URL');
  const seen = new Set<string>();
  const startUrls: Array<{ url: string }> = [];
  for (const candidate of values) {
    if (typeof candidate !== 'string' || candidate.trim() === '') invalid('startUrls contiene una URL vacía');
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      invalid(`URL inválida: ${candidate}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      invalid(`startUrls solo acepta http/https: ${candidate}`);
    }
    if (seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    startUrls.push({ url: parsed.href });
  }
  return startUrls;
}

function normalizeGlobs(values: readonly string[] | undefined, name: string): string[] | undefined {
  if (values === undefined) return undefined;
  for (const value of values) {
    if (typeof value !== 'string' || value.trim() === '') invalid(`${name} contiene un patrón vacío`);
  }
  return [...values];
}

// Construye un input válido y limitado. maxResults se iguala al tope para que
// el Actor no almacene más páginas de las permitidas por el preset.
export function websiteContentCrawlerInput(
  startUrls: string | readonly string[],
  options: WebsiteContentCrawlerOptions = {},
): WebsiteContentCrawlerInput {
  const cap = options.maxCrawlPages ?? CRAWLER_PAGE_CAP_DEFAULT;
  if (!Number.isInteger(cap) || cap < 1 || cap > CRAWLER_PAGE_CAP_MAX) {
    invalid(`maxCrawlPages debe ser entero entre 1 y ${CRAWLER_PAGE_CAP_MAX}`);
  }
  const depth = options.maxCrawlDepth ?? CRAWLER_DEPTH_DEFAULT;
  if (!Number.isInteger(depth) || depth < 0 || depth > CRAWLER_DEPTH_MAX) {
    invalid(`maxCrawlDepth debe ser entero entre 0 y ${CRAWLER_DEPTH_MAX}`);
  }
  if (options.crawlerType !== undefined && !CRAWLER_TYPES.includes(options.crawlerType)) {
    invalid(`crawlerType debe ser uno de ${CRAWLER_TYPES.join(', ')}`);
  }
  if (options.maxConcurrency !== undefined && (!Number.isInteger(options.maxConcurrency) || options.maxConcurrency < 1)) {
    invalid('maxConcurrency debe ser entero >= 1');
  }

  const include = normalizeGlobs(options.includeUrlGlobs, 'includeUrlGlobs');
  const exclude = normalizeGlobs(options.excludeUrlGlobs, 'excludeUrlGlobs');
  return {
    startUrls: normalizeStartUrls(startUrls),
    maxCrawlPages: cap,
    maxCrawlDepth: depth,
    maxResults: cap,
    crawlerType: options.crawlerType ?? 'playwright:adaptive',
    saveMarkdown: options.saveMarkdown ?? true,
    respectRobotsTxtFile: options.respectRobotsTxtFile ?? true,
    proxyConfiguration: { useApifyProxy: options.useApifyProxy ?? true },
    ...(include !== undefined ? { includeUrlGlobs: include } : {}),
    ...(exclude !== undefined ? { excludeUrlGlobs: exclude } : {}),
    ...(options.maxConcurrency !== undefined ? { maxConcurrency: options.maxConcurrency } : {}),
    ...(options.useSitemaps !== undefined ? { useSitemaps: options.useSitemaps } : {}),
  };
}
