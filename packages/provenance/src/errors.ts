// Errores tipados de provenance. Fuentes oficiales leídas:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/
// https://docs.fly.io/sprites/concepts/connectors
// Cada fallo lleva un código estable para bifurcar sin leer mensajes. Sin llaves
// ni tokens en código o logs; un error de API nunca es "no" ni lista vacía.

export const PROVENANCE_ERROR_CODES = [
  'invalid_card',
  'invalid_claim',
  'invalid_context',
  'invalid_conflict',
  'invalid_option',
  'invalid_chain',
  'permission_denied',
  'storage',
  'transport',
  'remote',
] as const;

export type ProvenanceErrorCode = (typeof PROVENANCE_ERROR_CODES)[number];

export interface ProvenanceErrorOptions {
  cause?: unknown;
  status?: number;
}

export class ProvenanceError extends Error {
  readonly code: ProvenanceErrorCode;
  readonly status: number | null;

  constructor(code: ProvenanceErrorCode, message: string, options: ProvenanceErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ProvenanceError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isProvenanceError(error: unknown, code?: ProvenanceErrorCode): error is ProvenanceError {
  return error instanceof ProvenanceError && (code === undefined || error.code === code);
}
