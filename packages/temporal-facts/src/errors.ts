// Errores tipados del módulo. Un fallo de API nunca se convierte en "no" ni en
// una lista vacía: siempre se lanza TemporalFactsError con un código estable.

export const TEMPORAL_FACTS_ERROR_CODES = [
  'invalid_fact',
  'invalid_query',
  'invalid_option',
  'not_found',
  'conflict',
  'corrupt',
  'transport',
] as const;

export type TemporalFactsErrorCode = (typeof TEMPORAL_FACTS_ERROR_CODES)[number];

export interface TemporalFactsErrorOptions {
  cause?: unknown;
  status?: number;
}

export class TemporalFactsError extends Error {
  readonly code: TemporalFactsErrorCode;
  readonly status: number | null;

  constructor(code: TemporalFactsErrorCode, message: string, options: TemporalFactsErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'TemporalFactsError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isTemporalFactsError(error: unknown, code?: TemporalFactsErrorCode): error is TemporalFactsError {
  return error instanceof TemporalFactsError && (code === undefined || error.code === code);
}
