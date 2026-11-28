// Errores tipados del transporte de conectores. Códigos HTTP documentados en
// https://docs.fly.io/sprites/concepts/connectors#common-errors
// Cada fallo lleva un código
// estable, el request id devuelto por la API (cuando existe) y el número de
// intentos. Los mensajes nunca incluyen tokens ni URLs con credenciales.
// Los errores de una API se lanzan: nunca se convierten en "no" ni en lista vacía.

export const GATEWAY_ERROR_CODES = [
  'invalid',
  'transport',
  'timeout',
  'aborted',
  'auth',
  'forbidden',
  'not_found',
  'rate_limited',
  'server',
  'http',
  'parse',
] as const;

export type GatewayErrorCode = (typeof GATEWAY_ERROR_CODES)[number];

export interface GatewayErrorOptions {
  readonly cause?: unknown;
  readonly status?: number | null;
  readonly requestId?: string | null;
  readonly retryable?: boolean;
  readonly attempts?: number;
  readonly retryAfterMs?: number | null;
}

export class GatewayError extends Error {
  readonly code: GatewayErrorCode;
  readonly status: number | null;
  readonly requestId: string | null;
  readonly retryable: boolean;
  readonly attempts: number;
  readonly retryAfterMs: number | null;

  constructor(code: GatewayErrorCode, message: string, options: GatewayErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'GatewayError';
    this.code = code;
    this.status = options.status ?? null;
    this.requestId = options.requestId ?? null;
    this.retryable = options.retryable ?? false;
    this.attempts = options.attempts ?? 1;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }

  // Serialización segura para logs o para el caller: sin cause (que puede
  // contener una URL con un token) y sin stack.
  toJSON(): {
    code: GatewayErrorCode;
    message: string;
    status: number | null;
    requestId: string | null;
    retryable: boolean;
    attempts: number;
    retryAfterMs: number | null;
  } {
    return {
      code: this.code,
      message: this.message,
      status: this.status,
      requestId: this.requestId,
      retryable: this.retryable,
      attempts: this.attempts,
      retryAfterMs: this.retryAfterMs,
    };
  }
}

export function isGatewayError(error: unknown, code?: GatewayErrorCode): error is GatewayError {
  return error instanceof GatewayError && (code === undefined || error.code === code);
}

// Mapeo de estados HTTP a errores tipados. Las respuestas 2xx nunca llegan aquí.
export function classifyStatus(status: number): GatewayErrorCode {
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limited';
  if (status >= 500 && status <= 599) return 'server';
  return 'http';
}

// Solo se reintentan fallos pasajeros: red, timeout, 429 y 5xx.
// Un 401/403/404 o un 4xx cualquiera es una respuesta definitiva.
export function isRetryableCode(code: GatewayErrorCode): boolean {
  return code === 'transport' || code === 'timeout' || code === 'rate_limited' || code === 'server';
}

export function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}
