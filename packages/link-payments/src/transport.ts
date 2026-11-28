// Transporte HTTP inyectable y construcción de la URL del gateway de Sprites.
// Modo gateway: https://api.sprites.dev/v1/gateway/link/<connection_id>/<path>
// El gateway añade y refresca el token real de Link; el Sprite NO envía
// Authorization y nunca ve la llave. Modo directo: solo para desarrollo local,
// con una baseUrl propia y un header inyectado por el llamador, jamás literal.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { LinkPaymentsError, statusErrorCode } from './errors.ts';
import { assertValidConnectionId } from './validation.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export const fetchTransport: HttpTransport = async (request) => {
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });
  } catch (error) {
    // No se incluye la URL completa ni headers: pueden contener identificadores
    // de conexión. El mensaje de error de red tampoco se reenvía tal cual.
    throw new LinkPaymentsError('transport', `fallo de red en ${request.method} al gateway de Link`, { cause: error });
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return { status: response.status, headers, body: new Uint8Array(await response.arrayBuffer()) };
};

export function gatewayBaseUrl(connectionId: string): string {
  assertValidConnectionId(connectionId);
  return `${SPRITES_GATEWAY_BASE}/link/${encodeURIComponent(connectionId)}`;
}

export function spendRequestsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/spend_requests`;
}

export function jsonRequestHeaders(includeContentType: boolean): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (includeContentType) headers['content-type'] = 'application/json';
  return headers;
}

function bodyText(body: Uint8Array): string {
  return new TextDecoder().decode(body);
}

function errorMessage(body: Uint8Array): string {
  try {
    const parsed: unknown = JSON.parse(bodyText(body));
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      for (const key of ['message', 'error', 'detail'] as const) {
        const value = record[key];
        if (typeof value === 'string' && value.length > 0) return value.slice(0, 300);
      }
    }
  } catch {
    // Un cuerpo no JSON no aporta detalle útil; el código HTTP manda.
  }
  return '';
}

export function assertStatus(response: HttpResponse, context: string): HttpResponse {
  if (response.status >= 200 && response.status < 300) return response;
  const detail = errorMessage(response.body);
  throw new LinkPaymentsError(statusErrorCode(response.status), `${context}: HTTP ${response.status}${detail ? ` (${detail})` : ''}`, {
    status: response.status,
  });
}

export function parseJsonBody(response: HttpResponse, context: string): unknown {
  const text = bodyText(response.body).trim();
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new LinkPaymentsError('parse', `${context}: cuerpo JSON inválido`);
  }
}

// En modo gateway se verifica que ningún adapter haya metido Authorization.
export function assertNoAuthorization(headers: Record<string, string>): void {
  if (Object.keys(headers).some((name) => name.toLowerCase() === 'authorization')) {
    throw new LinkPaymentsError('auth', 'el gateway de Sprites no debe recibir Authorization');
  }
}
