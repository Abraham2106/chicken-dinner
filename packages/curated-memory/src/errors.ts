// Errores tipados de la memoria curada. Cada fallo lleva un código estable
// para que los llamadores bifurquen sin depender del texto del mensaje.

export const CURATED_MEMORY_ERROR_CODES = [
  'invalid_record',
  'invalid_option',
  'gate_denied',
  'not_found',
  'conflict',
  'corrupt',
  'unsupported',
  'transport',
  'remote',
] as const;

export type CuratedMemoryErrorCode = (typeof CURATED_MEMORY_ERROR_CODES)[number];

export interface CuratedMemoryErrorOptions {
  cause?: unknown;
  status?: number;
}

export class CuratedMemoryError extends Error {
  readonly code: CuratedMemoryErrorCode;
  readonly status: number | null;

  constructor(code: CuratedMemoryErrorCode, message: string, options: CuratedMemoryErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'CuratedMemoryError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isCuratedMemoryError(error: unknown, code?: CuratedMemoryErrorCode): error is CuratedMemoryError {
  return error instanceof CuratedMemoryError && (code === undefined || error.code === code);
}
