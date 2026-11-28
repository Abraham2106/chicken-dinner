// Errores tipados del módulo. Todos los fallos de API, juez o transporte se
// preservan como errores con código estable: nunca se convierten en un "no"
// (veredicto fail) ni en una lista vacía de resultados.

export const EVALS_ERROR_CODES = [
  'invalid_option',
  'invalid_case',
  'invalid_suite',
  'invalid_rubric',
  'seal_broken',
  'invalid_check_result',
  'judge_failed',
  'invalid_judge_result',
  'rubric_mismatch',
  'runner_failed',
  'transport',
  'not_found',
] as const;

export type EvalsErrorCode = (typeof EVALS_ERROR_CODES)[number];

export interface EvalsErrorOptions {
  cause?: unknown;
  status?: number;
}

export class EvalsError extends Error {
  readonly code: EvalsErrorCode;
  readonly status: number | null;

  constructor(code: EvalsErrorCode, message: string, options: EvalsErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'EvalsError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isEvalsError(error: unknown, code?: EvalsErrorCode): error is EvalsError {
  return error instanceof EvalsError && (code === undefined || error.code === code);
}

/** Normaliza un error ajeno sin perder su causa ni disfrazarlo de resultado. */
export function asEvalsError(error: unknown, code: EvalsErrorCode, fallbackMessage: string): EvalsError {
  if (error instanceof EvalsError) return error;
  // El mensaje es opaco a propósito: el detalle sensible queda solo en `cause`.
  return new EvalsError(code, fallbackMessage, { cause: error });
}
