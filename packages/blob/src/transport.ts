// Transporte HTTP inyectable. Los adapters remotos (S3, Box) no llaman a fetch
// directamente: reciben un HttpTransport. Por defecto se usa el fetch global; en tests
// se inyecta un transporte que habla con un servidor falso de node:http.

import { BlobError, type BlobErrorCode } from './port.ts';

export interface HttpRequest {
  method: 'GET' | 'PUT' | 'POST' | 'HEAD' | 'DELETE';
  url: URL;
  headers: Record<string, string>;
  body?: Uint8Array | undefined;
}

export interface HttpResponse {
  status: number;
  // Claves en minúscula.
  headers: Record<string, string>;
  body: Uint8Array;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export const fetchTransport: HttpTransport = async (request) => {
  let response: Response;
  try {
    // Copia en un Uint8Array sobre ArrayBuffer concreto, que es lo que fetch acepta como BodyInit.
    const body = request.body === undefined || request.method === 'HEAD' ? undefined : new Uint8Array(request.body);
    response = await fetch(request.url, { method: request.method, headers: request.headers, body });
  } catch (error) {
    throw new BlobError('network', `fallo de red en ${request.method} ${request.url.host}`, { cause: error });
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const body = request.method === 'HEAD' ? new Uint8Array() : new Uint8Array(await response.arrayBuffer());
  return { status: response.status, headers, body };
};

// Mapeo de códigos HTTP a errores tipados del puerto.
export function httpErrorCode(status: number): BlobErrorCode {
  if (status === 404 || status === 410) return 'not_found';
  if (status === 412 || status === 409) return 'precondition_failed';
  if (status === 401 || status === 403) return 'auth';
  if (status === 400 || status === 416 || status === 413 || status === 422) return 'invalid';
  return 'network';
}

export function textOf(body: Uint8Array): string {
  return new TextDecoder().decode(body);
}

// Lanza BlobError para respuestas no exitosas. `allowed` lista estados que el llamador
// interpreta por su cuenta (p. ej. 404 en HEAD o 206 en GET con rango).
export function assertStatus(
  response: HttpResponse,
  allowed: readonly number[],
  context: string,
  extractMessage: (body: Uint8Array) => string,
): HttpResponse {
  if (allowed.includes(response.status) || (response.status >= 200 && response.status < 300)) {
    return response;
  }
  const detail = extractMessage(response.body);
  throw new BlobError(httpErrorCode(response.status), `${context}: HTTP ${response.status}${detail ? ` (${detail})` : ''}`, {
    status: response.status,
  });
}

// Lectura case-insensitive de un header ya normalizado a minúsculas.
export function header(headers: Record<string, string>, name: string): string | undefined {
  return headers[name.toLowerCase()];
}
