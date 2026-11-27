// Errores del kernel. Convenciones de código (son parte del contrato público y
// no se renombran una vez publicados):
// - minúsculas, segmentos separados por punto, guion bajo dentro del segmento:
//   "config.invalid", "plugin.missing_dependency", "invalid_argument".
// - El paquete que falla usa su espacio de nombres ("kv.conflict", "blob.not_found").
// - Los códigos del kernel están en CORE_ERROR_CODES. Otros paquetes pueden añadir
//   los suyos: el tipo es abierto pero el formato se valida en runtime.

import { redact } from './redact.ts';

export const CORE_ERROR_CODES = [
  'internal',
  'invalid_argument',
  'invalid_duration',
  'invalid_cron',
  'cancelled',
  'timeout',
  'id.overflow',
  'plugin.duplicate',
  'plugin.cycle',
  'plugin.missing_dependency',
  'config.invalid',
] as const;

export type CoreErrorCode = (typeof CORE_ERROR_CODES)[number];

/** Código conocido del kernel o un código de paquete con el formato válido. */
export type CdErrorCode = CoreErrorCode | (string & {});

const CODE_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;

export function isValidErrorCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

export interface CdErrorOptions {
  /** Error original que provocó este fallo. */
  readonly cause?: unknown;
  /** Datos de diagnóstico. Se redactan al serializar. */
  readonly details?: Readonly<Record<string, unknown>>;
  /** Si un reintento tiene sentido. Por defecto false. */
  readonly retryable?: boolean;
}

export interface CdErrorJson {
  readonly name: string;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly details: unknown;
  readonly cause?: unknown;
}

export class CdError extends Error {
  readonly code: CdErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  readonly retryable: boolean;

  constructor(code: CdErrorCode, message: string, options: CdErrorOptions = {}) {
    if (!isValidErrorCode(code)) {
      throw new TypeError(`Código de error inválido: "${code}"`);
    }
    super(message, { cause: options.cause });
    this.name = 'CdError';
    this.code = code;
    this.details = Object.freeze({ ...(options.details ?? {}) });
    this.retryable = options.retryable ?? false;
  }

  toJSON(): CdErrorJson {
    const json: { -readonly [K in keyof CdErrorJson]: CdErrorJson[K] } = {
      name: this.name,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      details: redact(this.details),
    };
    if (this.cause !== undefined) json.cause = redact(this.cause);
    return json;
  }
}

export function isCdError(error: unknown, code?: CdErrorCode): error is CdError {
  return error instanceof CdError && (code === undefined || error.code === code);
}

/** Envuelve cualquier valor lanzado en un CdError. Los CdError pasan sin cambios. */
export function toCdError(error: unknown): CdError {
  if (error instanceof CdError) return error;
  const message = error instanceof Error ? error.message : 'Error inesperado';
  return new CdError('internal', message, { cause: error });
}
