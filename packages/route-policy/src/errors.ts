// Errores tipados del paquete. Un fallo de lectura o de validación nunca se
// transforma en una denegación: el error viaja con su código y la HTTP adapter
// decide qué status devolver (400 para entrada inválida, 500 para fallo interno).

export const ROUTE_POLICY_ERROR_CODES = [
  'invalid_policy',
  'invalid_request',
  'invalid_http_request',
  'not_found',
  'decision_failed',
] as const;

export type RoutePolicyErrorCode = (typeof ROUTE_POLICY_ERROR_CODES)[number];

export interface RoutePolicyErrorOptions {
  readonly cause?: unknown;
}

export class RoutePolicyError extends Error {
  readonly code: RoutePolicyErrorCode;
  readonly path: string;

  constructor(code: RoutePolicyErrorCode, path: string, message: string, options: RoutePolicyErrorOptions = {}) {
    super(`${path}: ${message}`, { cause: options.cause });
    this.name = 'RoutePolicyError';
    this.code = code;
    this.path = path;
  }
}

export function fail(code: RoutePolicyErrorCode, path: string, message: string): never {
  throw new RoutePolicyError(code, path, message);
}

export function isRoutePolicyError(error: unknown, code?: RoutePolicyErrorCode): error is RoutePolicyError {
  return error instanceof RoutePolicyError && (code === undefined || error.code === code);
}
