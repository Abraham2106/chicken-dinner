import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isApifyError, websiteContentCrawlerInput, CRAWLER_PAGE_CAP_MAX } from '../src/index.ts';

describe('preset website-content-crawler', () => {
  it('aplica el tope por defecto y lo replica en maxResults', () => {
    const input = websiteContentCrawlerInput(['https://example.com/a', 'https://example.com/b']);
    assert.equal(input.maxCrawlPages, 25);
    assert.equal(input.maxResults, 25);
    assert.equal(input.maxCrawlDepth, 2);
    assert.deepEqual(input.startUrls, [
      { url: 'https://example.com/a' },
      { url: 'https://example.com/b' },
    ]);
  });

  it('normaliza una URL única, deduplica y conserva el orden', () => {
    const input = websiteContentCrawlerInput(['https://example.com', 'https://example.com/', 'https://otro.com']);
    assert.deepEqual(input.startUrls, [
      { url: 'https://example.com/' },
      { url: 'https://otro.com/' },
    ]);
  });

  it('acepta un tope explícito hasta el máximo y opciones extra', () => {
    const input = websiteContentCrawlerInput('https://example.com', {
      maxCrawlPages: CRAWLER_PAGE_CAP_MAX,
      maxCrawlDepth: 0,
      crawlerType: 'cheerio',
      includeUrlGlobs: ['**/docs/**'],
      excludeUrlGlobs: ['**/blog/**'],
      maxConcurrency: 5,
      useSitemaps: true,
    });
    assert.equal(input.maxCrawlPages, CRAWLER_PAGE_CAP_MAX);
    assert.equal(input.maxCrawlDepth, 0);
    assert.equal(input.crawlerType, 'cheerio');
    assert.deepEqual(input.includeUrlGlobs, ['**/docs/**']);
    assert.deepEqual(input.excludeUrlGlobs, ['**/blog/**']);
    assert.equal(input.maxConcurrency, 5);
    assert.equal(input.useSitemaps, true);
  });

  it('rechaza URLs vacías, esquemas no http y listas vacías', () => {
    assert.throws(() => websiteContentCrawlerInput([]), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(''), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput('ftp://example.com'), (error: unknown) => isApifyError(error, 'invalid_input'));
  });

  it('rechaza un tope fuera de rango, profundidad inválida y crawlerType desconocido', () => {
    const url = 'https://example.com';
    assert.throws(() => websiteContentCrawlerInput(url, { maxCrawlPages: 0 }), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(url, { maxCrawlPages: CRAWLER_PAGE_CAP_MAX + 1 }), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(url, { maxCrawlPages: 1.5 }), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(url, { maxCrawlDepth: 51 }), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(url, { crawlerType: 'http' as 'cheerio' }), (error: unknown) => isApifyError(error, 'invalid_input'));
  });

  it('rechaza globs vacíos y concurrencia no entera', () => {
    const url = 'https://example.com';
    assert.throws(() => websiteContentCrawlerInput(url, { includeUrlGlobs: [''] }), (error: unknown) => isApifyError(error, 'invalid_input'));
    assert.throws(() => websiteContentCrawlerInput(url, { maxConcurrency: 0 }), (error: unknown) => isApifyError(error, 'invalid_input'));
  });
});
