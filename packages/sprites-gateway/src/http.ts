// Cliente HTTP inyectable. El transporte por defecto usa el fetch global, pero
// los tests inyectan servidores falsos de node:http o ejecutores simulados.
// Ninguna credencial se escribe en mensajes: los fallos de red se identifican
// solo por host.
// Documentación oficial: https://docs.fly.io/sprites/concepts/connectors

import { GatewayError } from './errors.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

const REQUEST_ID_HEADERS = ['x-request-id', 'fly-request-id', 'x-amzn-requestid', 'request-id'] as const;

export function normalizeHeaders(source?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (source === undefined) return out;
  if (source instanceof Headers) {
    source.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(source)) {
    for (const entry of source) {
      const key = entry[0];
      const value = entry[1];
      if (key !== undefined && value !== undefined) out[key.toLowerCase()] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(source)) out[key.toLowerCase()] = value;
  return out;
}

export function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

// El request id puede venir en una cabecera o en el cuerpo JSON del error.
export function requestIdFrom(headers: Readonly<Record<string, string>>, body: string): string | null {
  for (const name of REQUEST_ID_HEADERS) {
    const value = headerValue(headers, name);
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  if (body === '') return null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const object = parsed as Record<string, unknown>;
    for (const key of ['request_id', 'requestId']) {
      const value = object[key];
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
  } catch {
    return null;
  }
  return null;
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}

export function isAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { name?: unknown; code?: unknown; cause?: unknown };
    if (candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR') return true;
    current = candidate.cause;
  }
  return false;
}

// Retry-After: segundos o fecha HTTP (RFC 9110 §10.2.3).
// https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After
export function retryAfterMs(headers: Readonly<Record<string, string>>, now: () => number): number | null {
  const raw = headerValue(headers, 'retry-after');
  if (raw === undefined || raw.trim() === '') return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    const ms = seconds * 1000;
    return Number.isFinite(ms) ? ms : null;
  }
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now());
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    let response: Response;
    try {
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: { ...request.headers },
        body: request.body,
        signal: request.signal,
      });
    } catch (cause) {
      if (request.signal?.aborted === true || isAbortError(cause)) {
        throw new GatewayError('aborted', 'petición abortada', { cause });
      }
      throw new GatewayError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    try {
      const body = request.method === 'HEAD' ? '' : await response.text();
      return { status: response.status, headers: normalizeHeaders(response.headers), body };
    } catch (cause) {
      if (request.signal?.aborted === true || isAbortError(cause)) {
        throw new GatewayError('aborted', 'petición abortada', { cause });
      }
      throw new GatewayError('transport', `fallo al leer la respuesta de ${safeHost(request.url)}`, { cause });
    }
  };
}
