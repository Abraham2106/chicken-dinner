// Errores tipados del reconstructor de Sprites. Cada fallo lleva un código
// estable para que los llamadores bifurquen sin leer mensajes.

export const SPRITE_REBUILD_ERROR_CODES = [
  'invalid_input',
  'executor_failed',
  'transport_failed',
  'api_error',
  'health_check_failed',
  'policy_violation',
  'report_failed',
  'timeout',
] as const;

export type SpriteRebuildErrorCode = (typeof SPRITE_REBUILD_ERROR_CODES)[number];

export interface SpriteRebuildErrorOptions {
  cause?: unknown;
  status?: number;
  details?: Readonly<Record<string, unknown>>;
}

export class SpriteRebuildError extends Error {
  readonly code: SpriteRebuildErrorCode;
  readonly status: number | null;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: SpriteRebuildErrorCode, message: string, options: SpriteRebuildErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'SpriteRebuildError';
    this.code = code;
    this.status = options.status ?? null;
    this.details = options.details ?? {};
  }
}

export function isSpriteRebuildError(error: unknown, code?: SpriteRebuildErrorCode): error is SpriteRebuildError {
  return error instanceof SpriteRebuildError && (code === undefined || error.code === code);
}
