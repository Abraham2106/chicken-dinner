// Errores tipados del medidor de contexto. Cada fallo lleva un código estable
// para que los llamadores bifurquen sin depender del texto del mensaje.

export const CONTEXT_METER_ERROR_CODES = [
  'invalid_option',
  'invalid_usage',
  'invalid_measurement',
  'invalid_price',
  'missing_price',
  'not_found',
  'measurement_failed',
  'sink_failed',
] as const;

export type ContextMeterErrorCode = (typeof CONTEXT_METER_ERROR_CODES)[number];

export interface ContextMeterErrorOptions {
  cause?: unknown;
}

export class ContextMeterError extends Error {
  readonly code: ContextMeterErrorCode;

  constructor(code: ContextMeterErrorCode, message: string, options: ContextMeterErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ContextMeterError';
    this.code = code;
  }
}

export function isContextMeterError(error: unknown, code?: ContextMeterErrorCode): error is ContextMeterError {
  return error instanceof ContextMeterError && (code === undefined || error.code === code);
}
