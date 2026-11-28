// Errores tipados del ciclo de aprendizaje. Ningún fallo de evaluación,
// reloj o almacenamiento se disfraza de "no sé", de "incorrecto" ni de lista
// vacía: siempre se propaga como error con código estable y causa conservada.

export const LEARNING_LOOP_ERROR_CODES = [
  'invalid_option',
  'invalid_card',
  'invalid_attempt',
  'invalid_clock',
  'invalid_evaluator_result',
  'duplicate_card',
  'card_not_found',
  'recall_required',
  'evaluation_failed',
  'storage_failed',
] as const;

export type LearningLoopErrorCode = (typeof LEARNING_LOOP_ERROR_CODES)[number];

export interface LearningLoopErrorOptions {
  readonly cause?: unknown;
}

export class LearningLoopError extends Error {
  readonly code: LearningLoopErrorCode;

  constructor(code: LearningLoopErrorCode, message: string, options: LearningLoopErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'LearningLoopError';
    this.code = code;
  }
}

export function isLearningLoopError(error: unknown, code?: LearningLoopErrorCode): error is LearningLoopError {
  return error instanceof LearningLoopError && (code === undefined || error.code === code);
}

/** Normaliza fallos ajenos sin perder la causa ni inventar un resultado. */
export function asLearningLoopError(
  error: unknown,
  code: LearningLoopErrorCode,
  fallbackMessage: string,
): LearningLoopError {
  if (error instanceof LearningLoopError) return error;
  return new LearningLoopError(code, fallbackMessage, { cause: error });
}
