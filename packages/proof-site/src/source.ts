// Fuentes de FACTS.json: archivo local, HTTP con transporte inyectable y un
// adaptador en memoria para pruebas. Todas entregan datos crudos; la
// validación estricta se hace después, en `loadFacts`.

import { readFile } from 'node:fs/promises';
import { fail, isProofSiteError, ProofSiteError } from './errors.ts';
import { fetchTransport } from './http.ts';
import type { HttpTransport } from './http.ts';
import type { FactsDocument, FactsSource } from './types.ts';
import { parseFacts, parseFactsJson } from './validate.ts';

export function createMemoryFactsSource(value: unknown): FactsSource {
  return {
    name: 'memoria',
    load: async () => value,
  };
}

export function createFileFactsSource(path: string): FactsSource {
  if (typeof path !== 'string' || path.trim().length === 0) {
    fail('invalid_option', 'path: se esperaba una ruta no vacía', { path: 'path' });
  }
  return {
    name: `archivo:${path}`,
    load: async () => {
      try {
        return await readFile(path, 'utf8');
      } catch (cause) {
        throw new ProofSiteError('io', `no se pudo leer FACTS.json en ${path}`, { cause });
      }
    },
  };
}

export interface HttpFactsSourceOptions {
  readonly url: string;
  readonly transport?: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
}

export function createHttpFactsSource(options: HttpFactsSourceOptions): FactsSource {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    fail('invalid_option', 'options: se esperaba un objeto', { path: 'options' });
  }
  if (typeof options.url !== 'string' || options.url.trim().length === 0) {
    fail('invalid_option', 'options.url: se esperaba una URL no vacía', { path: 'options.url' });
  }
  let url: URL;
  try {
    url = new URL(options.url);
  } catch (cause) {
    throw new ProofSiteError('invalid_option', 'options.url: URL no válida', { path: 'options.url', cause });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('invalid_option', 'options.url: solo se admiten esquemas http: y https:', { path: 'options.url' });
  }
  if (options.transport !== undefined && typeof options.transport !== 'function') {
    fail('invalid_option', 'options.transport: se esperaba una función', { path: 'options.transport' });
  }
  const transport = options.transport ?? fetchTransport;
  const headers = { ...(options.headers ?? {}) };
  delete headers['authorization'];
  return {
    name: `http:${url.origin}${url.pathname}`,
    load: async () => {
      let response: Awaited<ReturnType<HttpTransport>>;
      try {
        response = await transport({ method: 'GET', url, headers });
      } catch (cause) {
        if (isProofSiteError(cause)) throw cause;
        throw new ProofSiteError('transport', `fallo de transporte HTTP al leer ${url.pathname}`, { cause });
      }
      if (response.status < 200 || response.status >= 300) {
        throw new ProofSiteError('remote', `FACTS.json: respuesta HTTP ${response.status}`, {
          status: response.status,
        });
      }
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(response.body);
      } catch (cause) {
        throw new ProofSiteError('invalid_facts', 'FACTS.json no está codificado en UTF-8', {
          path: '$',
          cause,
        });
      }
    },
  };
}

export async function loadFacts(source: FactsSource): Promise<FactsDocument> {
  if (typeof source !== 'object' || source === null || typeof source.load !== 'function') {
    fail('invalid_option', 'source: se esperaba un FactsSource con load()', { path: 'source' });
  }
  const raw = await source.load();
  return typeof raw === 'string' ? parseFactsJson(raw) : parseFacts(raw);
}
