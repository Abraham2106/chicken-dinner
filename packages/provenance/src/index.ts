// API pública de @chicken-dinner/provenance. Fuentes oficiales leídas:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/
// https://docs.fly.io/sprites/concepts/connectors
// Sin llaves ni tokens en código o logs; un error de API nunca es "no" ni lista
// vacía. Los módulos hermanos se crean en paralelo y se reexportan completos.

export { PROVENANCE_ERROR_CODES, ProvenanceError, isProvenanceError } from './errors.ts';
export type { ProvenanceErrorCode, ProvenanceErrorOptions } from './errors.ts';

export { CONTEXT_PARTS, SHA1_PATTERN } from './types.ts';
export type {
  AuthorityPart,
  Claim,
  ClaimContext,
  ContextPart,
  FreshnessPart,
  PolicyEffect,
  PolicyPart,
  ProvenanceCard,
  SemanticsPart,
  SourceRef,
  SpriteUsage,
  ToolRun,
} from './types.ts';

export {
  assertValidProvenanceCard,
  assertValidSha1,
  isProvenanceCard,
  parseCardJson,
  renderCardJson,
  renderCardText,
} from './card.ts';

export { missingContextParts, hasAllContextParts, assertClaimContext, assertValidClaim } from './context.ts';

export { claimsConflict, resolveConflict, renderResolutionText } from './conflict.ts';
export type { Resolution } from './conflict.ts';

export { SPRITES_GATEWAY_BASE, fetchTransport, resolveEndpoint, requireOk } from './transport.ts';
export type { HttpRequest, HttpResponse, HttpTransport, RemoteAuth, RemoteEndpoint } from './transport.ts';

export { sha1Hex, encodeSourcePath, fetchSourceDigest, assertCardMatchesDigest } from './digest.ts';
