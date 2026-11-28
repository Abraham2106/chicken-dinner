// Errores tipados de @chicken-dinner/brain-hands.
// Un fallo de API nunca se traduce en `false`, `null` ni en una lista vacía:
// siempre se lanza un BrainHandsError con `code`. Los mensajes son estáticos
// (no incluyen código del modelo, salida de procesos ni credenciales).

export const BRAIN_HANDS_ERROR_CODES = [
  'invalid_argument',
  'not_found',
  'conflict',
  'provider_failed',
  'http_status',
  'protocol',
  'code_rejected',
  'exec_failed',
  'timeout',
  'expired',
  'teardown_failed',
  'state_corrupt',
  'closed',
] as const;

export type BrainHandsErrorCode = (typeof BRAIN_HANDS_ERROR_CODES)[number];

export type DetailValue = string | number | boolean;

export interface BrainHandsErrorOptions {
  cause?: unknown;
  status?: number;
  details?: Readonly<Record<string, DetailValue>>;
}

export class BrainHandsError extends Error {
  readonly code: BrainHandsErrorCode;
  readonly status: number | null;
  readonly details: Readonly<Record<string, DetailValue>>;

  constructor(code: BrainHandsErrorCode, message: string, options: BrainHandsErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'BrainHandsError';
    this.code = code;
    this.status = options.status ?? null;
    this.details = { ...(options.details ?? {}) };
  }
}

export function isBrainHandsError(error: unknown, code?: BrainHandsErrorCode): error is BrainHandsError {
  return error instanceof BrainHandsError && (code === undefined || error.code === code);
}

// Envuelve cualquier valor lanzado sin perder la causa, pero sin filtrar su
// mensaje: el mensaje que se muestra es siempre el que pasa el llamador.
export function asBrainHandsError(error: unknown, code: BrainHandsErrorCode, message: string): BrainHandsError {
  if (error instanceof BrainHandsError) return error;
  return new BrainHandsError(code, message, { cause: error });
}

export function invalidArgument(message: string, details?: Readonly<Record<string, DetailValue>>): never {
  throw new BrainHandsError('invalid_argument', message, { details });
}
