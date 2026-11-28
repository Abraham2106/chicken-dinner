// Errores tipados del puerto Jev. Cada fallo lleva un código estable.
// Ningún mensaje incluye credenciales ni cuerpos de respuesta que puedan contenerlas.

export const JEV_ERROR_CODES = [
  'invalid_request',
  'limit_exceeded',
  'invalid_option',
  'transport',
  'http',
  'invalid_response',
  'unsupported',
] as const;

export type JevErrorCode = (typeof JEV_ERROR_CODES)[number];

export interface JevErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
}

export class JevError extends Error {
  readonly code: JevErrorCode;
  readonly status: number | null;

  constructor(code: JevErrorCode, message: string, options: JevErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'JevError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isJevError(error: unknown, code?: JevErrorCode): error is JevError {
  return error instanceof JevError && (code === undefined || error.code === code);
}
