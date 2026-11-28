import { request as httpRequest, type IncomingHttpHeaders, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { NetworkGuard, NetworkVerdict } from './network.ts';

export interface PinnedResponse {
  statusCode: number;
  headers: IncomingHttpHeaders;
  body: Uint8Array;
  url: string;
  address: string;
}

export interface PinnedJsonResponse<T> {
  statusCode: number;
  headers: IncomingHttpHeaders;
  data: T;
  url: string;
  address: string;
}

export interface PinnedRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxBytes?: number;
}

export class PinnedRequestError extends Error {
  readonly code: 'denied' | 'missing_address' | 'too_large' | 'timeout' | 'transport';
  readonly verdict?: NetworkVerdict;
  constructor(code: PinnedRequestError['code'], message: string, verdict?: NetworkVerdict) {
    super(message);
    this.name = 'PinnedRequestError';
    this.code = code;
    this.verdict = verdict;
  }
}

// The validated address is supplied as Node's DNS lookup result, while TLS still uses the URL hostname.
export async function requestPinned(
  guard: NetworkGuard,
  url: string,
  options: PinnedRequestOptions = {},
): Promise<PinnedResponse> {
  const verdict = await guard.check(url);
  if (!verdict.allowed) throw new PinnedRequestError('denied', verdict.reason, verdict);
  if (verdict.address === undefined) throw new PinnedRequestError('missing_address', 'la guardia no devolvió una IP fijada', verdict);
  const parsed = new URL(verdict.url);
  const requester = parsed.protocol === 'https:' ? httpsRequest : parsed.protocol === 'http:' ? httpRequest : undefined;
  if (requester === undefined) throw new PinnedRequestError('transport', `protocolo no soportado: ${parsed.protocol}`);
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('maxBytes debe ser un entero no negativo');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs debe ser positivo');

  return new Promise<PinnedResponse>((resolve, reject) => {
    const lookup: NonNullable<RequestOptions['lookup']> = (_hostname, lookupOptions, callback) => {
      if (typeof lookupOptions === 'object' && lookupOptions.all) callback(null, [{ address: verdict.address as string, family: verdict.address?.includes(':') ? 6 : 4 }]);
      else callback(null, verdict.address as string, verdict.address?.includes(':') ? 6 : 4);
    };
    const request = requester(parsed, {
      method: options.method ?? 'GET',
      headers: options.headers,
      lookup,
      timeout: timeoutMs,
    }, (response) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      response.on('data', (chunk: Uint8Array) => {
        size += chunk.byteLength;
        if (size > maxBytes) {
          response.destroy(new PinnedRequestError('too_large', `respuesta supera ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({
        statusCode: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks),
        url: verdict.url,
        address: verdict.address as string,
      }));
    });
    request.on('timeout', () => request.destroy(new PinnedRequestError('timeout', `la solicitud superó ${timeoutMs} ms`)));
    request.on('error', (error: Error) => reject(error instanceof PinnedRequestError ? error : new PinnedRequestError('transport', error.message)));
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

export async function requestPinnedWithRedirects(
  guard: NetworkGuard,
  initialUrl: string,
  options: PinnedRequestOptions = {},
  maxRedirects = 10,
): Promise<PinnedResponse> {
  if (!Number.isSafeInteger(maxRedirects) || maxRedirects < 0) throw new RangeError('maxRedirects debe ser no negativo');
  let current = initialUrl;
  let nextOptions = options;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    const response = await requestPinned(guard, current, nextOptions);
    const location = response.headers.location;
    if (response.statusCode < 300 || response.statusCode >= 400 || typeof location !== 'string') return response;
    const next = new URL(location, response.url);
    const previous = new URL(response.url);
    if (next.origin !== previous.origin && nextOptions.headers !== undefined) {
      const headers = { ...nextOptions.headers };
      for (const key of Object.keys(headers)) {
        if (['authorization', 'proxy-authorization', 'cookie', 'cookie2'].includes(key.toLowerCase())) delete headers[key];
      }
      nextOptions = { ...nextOptions, headers };
    }
    current = next.href;
  }
  throw new PinnedRequestError('transport', `se superó el máximo de ${maxRedirects} redirecciones`);
}

export async function requestPinnedJson<T = unknown>(
  guard: NetworkGuard,
  url: string,
  options: PinnedRequestOptions = {},
): Promise<PinnedJsonResponse<T>> {
  const response = await requestPinned(guard, url, options);
  const text = new TextDecoder().decode(response.body);
  let data: unknown;
  try { data = JSON.parse(text) as unknown; }
  catch (error) {
    throw new PinnedRequestError('transport', `JSON inválido en ${response.url}: ${(error as Error).message}`);
  }
  return {
    statusCode: response.statusCode,
    headers: response.headers,
    data: data as T,
    url: response.url,
    address: response.address,
  };
}

export async function requestPinnedText(
  guard: NetworkGuard,
  url: string,
  options: PinnedRequestOptions = {},
): Promise<{ statusCode: number; headers: IncomingHttpHeaders; text: string; url: string; address: string }> {
  const response = await requestPinned(guard, url, options);
  return {
    statusCode: response.statusCode,
    headers: response.headers,
    text: new TextDecoder().decode(response.body),
    url: response.url,
    address: response.address,
  };
}
export interface PinnedRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryStatus?: readonly number[];
  signal?: AbortSignal;
}

export async function requestPinnedRetry(
  guard: NetworkGuard,
  url: string,
  requestOptions: PinnedRequestOptions = {},
  retryOptions: PinnedRetryOptions = {},
): Promise<PinnedResponse> {
  const method = (requestOptions.method ?? 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    throw new TypeError('los reintentos automáticos solo admiten GET, HEAD u OPTIONS');
  }
  const attempts = retryOptions.attempts ?? 3;
  const base = retryOptions.baseDelayMs ?? 100;
  const max = retryOptions.maxDelayMs ?? 2_000;
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 10) throw new RangeError('attempts debe estar entre 1 y 10');
  if (!Number.isFinite(base) || base < 0 || !Number.isFinite(max) || max < base) throw new RangeError('rango de backoff inválido');
  const statuses = new Set(retryOptions.retryStatus ?? [408, 425, 429, 500, 502, 503, 504]);
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (retryOptions.signal?.aborted) throw retryOptions.signal.reason;
    try {
      const response = await requestPinned(guard, url, requestOptions);
      if (!statuses.has(response.statusCode) || attempt + 1 === attempts) return response;
    } catch (error) {
      if (error instanceof PinnedRequestError && ['denied', 'missing_address', 'too_large'].includes(error.code)) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt + 1 === attempts) break;
    }
    const delay = Math.min(max, base * 2 ** attempt);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      const abort = (): void => { clearTimeout(timer); reject(retryOptions.signal?.reason); };
      retryOptions.signal?.addEventListener('abort', abort, { once: true });
      timer.unref();
    });
  }
  if (lastError !== undefined) throw lastError;
  throw new PinnedRequestError('transport', `respuesta transitoria después de ${attempts} intentos`);
}
