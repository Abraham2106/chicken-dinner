// Errores tipados del KV. Cada fallo lleva un código estable para que los
// llamadores bifurquen sin leer mensajes.

export const KV_ERROR_CODES = [
  'invalid_key',
  'invalid_value',
  'invalid_option',
  'invalid_cursor',
  'corrupt',
  'unsupported',
  'closed',
  'remote',
  'transport',
  'migration',
] as const;

export type KvErrorCode = (typeof KV_ERROR_CODES)[number];

export interface KvErrorOptions {
  cause?: unknown;
  status?: number;
}

export class KvError extends Error {
  readonly code: KvErrorCode;
  readonly status: number | null;

  constructor(code: KvErrorCode, message: string, options: KvErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'KvError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isKvError(error: unknown, code?: KvErrorCode): error is KvError {
  return error instanceof KvError && (code === undefined || error.code === code);
}
