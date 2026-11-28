// Errores tipados del calificador. Cada fallo lleva un código estable para que el
// llamador pueda bifurcar sin interpretar mensajes. Ningún error se silencia.

export const SCORER_ERROR_CODES = [
  'invalid_criteria',
  'invalid_run',
  'invalid_option',
  'missing_evaluator',
  'unknown_criterion',
  'proposal_exists',
  'invalid_decision',
  'transport',
  'io',
] as const;

export type ScorerErrorCode = (typeof SCORER_ERROR_CODES)[number];

export interface ScorerErrorOptions {
  cause?: unknown;
  status?: number;
}

export class ScorerError extends Error {
  readonly code: ScorerErrorCode;
  readonly status: number | null;

  constructor(code: ScorerErrorCode, message: string, options: ScorerErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ScorerError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isScorerError(error: unknown, code?: ScorerErrorCode): error is ScorerError {
  return error instanceof ScorerError && (code === undefined || error.code === code);
}
