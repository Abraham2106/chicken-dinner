// Errores tipados del sitio de prueba. Un fallo de lectura, validación o
// transporte nunca se convierte en "no", en una lista vacía ni en un 404:
// siempre llega con un código estable y un mensaje explícito.

export const PROOF_SITE_ERROR_CODES = [
  'invalid_facts',
  'invalid_option',
  'not_found',
  'method_not_allowed',
  'io',
  'transport',
  'remote',
  'internal',
] as const;

export type ProofSiteErrorCode = (typeof PROOF_SITE_ERROR_CODES)[number];

export interface ProofSiteErrorOptions {
  readonly cause?: unknown;
  readonly path?: string;
  readonly status?: number;
}

export class ProofSiteError extends Error {
  readonly code: ProofSiteErrorCode;
  readonly path: string | null;
  readonly status: number | null;

  constructor(code: ProofSiteErrorCode, message: string, options: ProofSiteErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ProofSiteError';
    this.code = code;
    this.path = options.path ?? null;
    this.status = options.status ?? null;
  }
}

export function fail(code: ProofSiteErrorCode, message: string, options?: ProofSiteErrorOptions): never {
  throw new ProofSiteError(code, message, options);
}

export function isProofSiteError(error: unknown, code?: ProofSiteErrorCode): error is ProofSiteError {
  return error instanceof ProofSiteError && (code === undefined || error.code === code);
}
