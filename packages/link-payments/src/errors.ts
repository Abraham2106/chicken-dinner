// Errores tipados del conector Link Agent Payments.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments
// Un fallo de red, de la API o de validación SIEMPRE lanza: nunca se traduce en
// `false`, `undefined` ni en una lista vacía. Así un error no se confunde con
// "el humano no aprobó" ni con "no hay solicitudes".

export const LINK_ERROR_CODES = [
  'invalid_request',
  'context_too_short',
  'amount_out_of_range',
  'invalid_currency',
  'invalid_merchant',
  'invalid_id',
  'unsupported_region',
  'auth',
  'not_found',
  'conflict',
  'rate_limited',
  'transport',
  'api',
  'parse',
  'approval_timeout',
  'approval_denied',
  'request_canceled',
  'request_expired',
  'request_failed',
  'card_unavailable',
  'card_expired',
  'limit_exceeded',
  'aborted',
] as const;

export type LinkErrorCode = (typeof LINK_ERROR_CODES)[number];

export interface LinkErrorOptions {
  cause?: unknown;
  status?: number;
}

export class LinkPaymentsError extends Error {
  readonly code: LinkErrorCode;
  readonly status: number | null;

  constructor(code: LinkErrorCode, message: string, options: LinkErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'LinkPaymentsError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isLinkPaymentsError(error: unknown, code?: LinkErrorCode): error is LinkPaymentsError {
  return error instanceof LinkPaymentsError && (code === undefined || error.code === code);
}

// Convierte estados HTTP a códigos estables del conector. 429 se separa para
// que el llamador pueda aplicar backoff sin inspeccionar mensajes.
export function statusErrorCode(status: number): LinkErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status === 400 || status === 422) return 'invalid_request';
  return 'api';
}
