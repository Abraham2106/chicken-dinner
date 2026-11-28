// Errores tipados del relevo. Un fallo de lectura, de la API o de validación
// nunca se convierte en "no hay relevo" ni en lista vacía: siempre se lanza.
// Códigos estables para que el llamador bifurque sin leer el mensaje.

export const HANDOFF_ERROR_CODES = [
  'invalid_handoff',
  'invalid_option',
  'not_found',
  'parse',
  'io',
  'transport',
  'api',
  'brief_budget',
  'incomplete',
] as const;

export type HandoffErrorCode = (typeof HANDOFF_ERROR_CODES)[number];

export interface HandoffErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
}

export class HandoffError extends Error {
  readonly code: HandoffErrorCode;
  readonly status: number | null;

  constructor(code: HandoffErrorCode, message: string, options: HandoffErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'HandoffError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isHandoffError(error: unknown, code?: HandoffErrorCode): error is HandoffError {
  return error instanceof HandoffError && (code === undefined || error.code === code);
}
