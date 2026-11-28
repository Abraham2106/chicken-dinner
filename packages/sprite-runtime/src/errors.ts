// Errores tipados del runtime de Sprite. Un fallo nunca se traduce en `false`,
// `null` ni en una lista vacía: siempre se lanza un RuntimeError con código.
// Ningún mensaje incluye credenciales, variables de entorno ni salida sin filtrar.

export const RUNTIME_ERROR_CODES = [
  'invalid_argument',
  'executor_failed',
  'transport_failed',
  'http_status',
  'not_found',
  'conflict',
  'protocol',
  'service_failed',
  'sleep_gate',
  'step_failed',
  'checkpoint_corrupt',
  'io_failed',
  'closed',
] as const;

export type RuntimeErrorCode = (typeof RUNTIME_ERROR_CODES)[number];

export type DetailValue = string | number | boolean;

export interface RuntimeErrorOptions {
  cause?: unknown;
  status?: number;
  details?: Readonly<Record<string, DetailValue>>;
}

export class RuntimeError extends Error {
  readonly code: RuntimeErrorCode;
  readonly status: number | null;
  readonly details: Readonly<Record<string, DetailValue>>;

  constructor(code: RuntimeErrorCode, message: string, options: RuntimeErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'RuntimeError';
    this.code = code;
    this.status = options.status ?? null;
    this.details = { ...(options.details ?? {}) };
  }
}

export function isRuntimeError(error: unknown, code?: RuntimeErrorCode): error is RuntimeError {
  return error instanceof RuntimeError && (code === undefined || error.code === code);
}

// Convierte cualquier valor lanzado en un RuntimeError sin perder la causa.
// Sirve para que los executors inyectables no puedan filtrar secretos en un mensaje.
export function asRuntimeError(error: unknown, code: RuntimeErrorCode, message: string): RuntimeError {
  if (isRuntimeError(error)) return error;
  return new RuntimeError(code, message, { cause: error });
}
