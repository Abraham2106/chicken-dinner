// Servidor HTTP real sobre node:http. El FACTS.json se valida y se congela al
// arrancar: durante las peticiones no hay I/O ni reloj, por lo que las rutas
// son deterministas y no pueden degradarse a una respuesta vacía.

import { ProofSiteError, fail } from './errors.ts';
import { listenHttp, writeHttpError } from './http.ts';
import type { ListeningServer } from './http.ts';
import { createMemoryFactsSource, loadFacts } from './source.ts';
import { buildSite } from './site.ts';
import { assertKeys } from './validate.ts';
import type { FactsDocument, FactsSource, RequestHandler, SitePage } from './types.ts';

const BASE_URL = 'http://proof-site.local';

export interface ProofSiteServerOptions {
  // Se acepta `unknown` a propósito: la validación ocurre en loadFacts/buildSite.
  readonly facts?: unknown;
  readonly source?: FactsSource;
  readonly host?: string;
  readonly port?: number;
}

export interface ProofSiteServer extends ListeningServer {
  readonly document: FactsDocument;
}

function requireOptionString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('invalid_option', `${path}: se esperaba una cadena no vacía`, { path });
  }
  return value;
}

function asFactsSource(value: unknown): FactsSource {
  if (typeof value !== 'object' || value === null || typeof (value as FactsSource).load !== 'function') {
    fail('invalid_option', 'options.source: se esperaba un FactsSource con load()', { path: 'options.source' });
  }
  return value as FactsSource;
}

interface ResolvedOptions {
  readonly source: FactsSource;
  readonly host: string;
  readonly port: number;
}

function resolveOptions(options: ProofSiteServerOptions): ResolvedOptions {
  const record = assertKeys(options, 'options', ['facts', 'source', 'host', 'port'], 'invalid_option');
  const hasFacts = Object.hasOwn(record, 'facts');
  const hasSource = Object.hasOwn(record, 'source');
  if (hasFacts === hasSource) {
    fail('invalid_option', 'options: se requiere exactamente uno de facts o source', { path: 'options' });
  }
  const host = record.host === undefined ? '127.0.0.1' : requireOptionString(record.host, 'options.host');
  let port = 0;
  if (record.port !== undefined) {
    if (typeof record.port !== 'number' || !Number.isInteger(record.port) || record.port < 0 || record.port > 65535) {
      fail('invalid_option', 'options.port: se esperaba un entero entre 0 y 65535', { path: 'options.port' });
    }
    port = record.port;
  }
  return {
    source: hasSource ? asFactsSource(record.source) : createMemoryFactsSource(record.facts),
    host,
    port,
  };
}

function pageMap(document: FactsDocument): ReadonlyMap<string, SitePage> {
  return new Map(buildSite(document).map((page) => [page.path, page]));
}

export function createProofSiteHandler(facts: FactsDocument): RequestHandler {
  const pages = pageMap(facts);
  return (req, res): void => {
    try {
      const method = req.method ?? 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        throw new ProofSiteError('method_not_allowed', `método no permitido: ${method}`, { path: method });
      }
      let path: string;
      try {
        path = new URL(req.url ?? '/', BASE_URL).pathname;
      } catch (cause) {
        throw new ProofSiteError('invalid_option', 'la URL de la petición no es válida', { cause });
      }
      if (path.length > 1) path = path.replace(/\/+$/, '');
      const page = pages.get(path);
      if (page === undefined) {
        throw new ProofSiteError('not_found', `ruta desconocida: ${path}`, { path });
      }
      const length = new TextEncoder().encode(page.body).byteLength;
      res.statusCode = 200;
      res.setHeader('Content-Type', page.contentType);
      res.setHeader('Content-Length', String(length));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(method === 'HEAD' ? '' : page.body);
    } catch (error) {
      writeHttpError(res, error);
    }
  };
}

export async function startProofSiteServer(options: ProofSiteServerOptions = {}): Promise<ProofSiteServer> {
  const resolved = resolveOptions(options);
  const document = await loadFacts(resolved.source);
  const server = await listenHttp(createProofSiteHandler(document), resolved.host, resolved.port);
  return { ...server, document };
}
