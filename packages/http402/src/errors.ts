// Errores tipados del módulo http402. Un fallo de una API nunca se convierte
// en un valor "falso": se lanza con un código estable para poder bifurcar.

export const HTTP402_ERROR_CODES = [
  'invalid_option',
  'transport',
  'invalid_challenge',
  'unsupported_scheme',
  'approval_required',
  'approval_denied',
  'budget_exceeded',
  'invalid_proof',
  'payment_rejected',
  'payment_failed',
  'api_error',
] as const;

export type Http402ErrorCode = (typeof HTTP402_ERROR_CODES)[number];

export interface Http402ErrorOptions {
  cause?: unknown;
  status?: number;
  proofId?: string;
}

export class Http402Error extends Error {
  readonly code: Http402ErrorCode;
  readonly status: number | null;
  readonly proofId: string | null;

  constructor(code: Http402ErrorCode, message: string, options: Http402ErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'Http402Error';
    this.code = code;
    this.status = options.status ?? null;
    this.proofId = options.proofId ?? null;
  }
}

export function isHttp402Error(error: unknown, code?: Http402ErrorCode): error is Http402Error {
  return error instanceof Http402Error && (code === undefined || error.code === code);
}

export function asHttp402Error(error: unknown, code: Http402ErrorCode, message: string): Http402Error {
  if (error instanceof Http402Error) return error;
  return new Http402Error(code, message, { cause: error });
}
