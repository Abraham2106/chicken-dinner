// Errores tipados del módulo. Ningún error de una API se convierte en un
// juicio negativo: se propaga como unknown/skipped y queda en la traza.

export const DECISION_ERROR_CODES = [
  'invalid_option',
  'invalid_question',
  'invalid_answer',
  'transport',
  'http',
  'protocol',
  'unavailable',
] as const;

export type DecisionErrorCode = (typeof DECISION_ERROR_CODES)[number];

export interface DecisionErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
  readonly question?: string;
}

export class DecisionError extends Error {
  readonly code: DecisionErrorCode;
  readonly status: number | null;
  readonly question: string | null;

  constructor(code: DecisionErrorCode, message: string, options: DecisionErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'DecisionError';
    this.code = code;
    this.status = options.status ?? null;
    this.question = options.question ?? null;
  }
}

export function isDecisionError(error: unknown, code?: DecisionErrorCode): error is DecisionError {
  return error instanceof DecisionError && (code === undefined || error.code === code);
}
