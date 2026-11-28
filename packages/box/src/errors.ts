// Errores tipados de @chicken-dinner/box. Ningún mensaje incluye credenciales,
// cuerpos de petición ni URLs completas: solo contexto de la operación.
// Referencia del formato de error de Box: https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors/

export const BOX_ERROR_CODES = [
  'invalid_option',
  'transport',
  'aborted',
  'http',
  'unexpected_response',
  'forbidden_write',
] as const;

export type BoxErrorCode = (typeof BOX_ERROR_CODES)[number];

export interface BoxErrorOptions {
  cause?: unknown;
  status?: number | null;
  apiCode?: string | null;
  requestId?: string | null;
}

export class BoxError extends Error {
  readonly code: BoxErrorCode;
  readonly status: number | null;
  readonly apiCode: string | null;
  readonly requestId: string | null;

  constructor(code: BoxErrorCode, message: string, options: BoxErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'BoxError';
    this.code = code;
    this.status = options.status ?? null;
    this.apiCode = options.apiCode ?? null;
    this.requestId = options.requestId ?? null;
  }
}

// Un error HTTP de Box nunca se convierte en "no hay nada": siempre se lanza.
export class BoxHttpError extends BoxError {
  constructor(status: number, apiCode: string | null, requestId: string | null, context: string, message: string) {
    super('http', `${context}: HTTP ${status}${apiCode ? ` (${apiCode})` : ''}${message ? `: ${message}` : ''}`, {
      status,
      apiCode,
      requestId,
    });
    this.name = 'BoxHttpError';
  }
}

// Guardia anti-sobrescritura del plan gratis: prohibido borrar y prohibido
// sustituir el contenido de un archivo existente (POST/PUT /files/{id}/content).
export class BoxForbiddenWrite extends BoxError {
  readonly method: string;
  readonly path: string;

  constructor(method: string, path: string, reason: string) {
    super('forbidden_write', `escritura prohibida (${method} ${path}): ${reason}`);
    this.name = 'BoxForbiddenWrite';
    this.method = method.toUpperCase();
    this.path = path;
  }
}

export function isBoxError(error: unknown, code?: BoxErrorCode): error is BoxError {
  return error instanceof BoxError && (code === undefined || error.code === code);
}

export function isBoxForbiddenWrite(error: unknown): error is BoxForbiddenWrite {
  return error instanceof BoxForbiddenWrite;
}
