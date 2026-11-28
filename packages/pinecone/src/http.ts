// Transporte HTTP inyectable. Ninguna petición sale de la máquina en los tests:
// se sustituye por un servidor falso de node:http o por una función scriptada.
// Referencia de autenticación y versionado:
//   https://docs.pinecone.io/reference/api/authentication
//   https://docs.pinecone.io/reference/api/versioning

import { transportError } from './errors.ts';

export type HttpMethod = 'GET' | 'POST' | 'DELETE';

export interface HttpRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  /** Nombres de cabecera normalizados a minúscula. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

/** Solo el host: la URL completa podría contener parámetros sensibles. */
export function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    let response: Response;
    try {
      const init: RequestInit = {
        method: request.method,
        headers: { ...request.headers },
      };
      if (request.body !== undefined) init.body = request.body;
      if (request.signal !== undefined) init.signal = request.signal;
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw transportError(`petición a ${safeHost(request.url)}`, cause);
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  };
}

export function canonicalHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}
