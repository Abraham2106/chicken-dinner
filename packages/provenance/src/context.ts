// Comprobación pura del contexto de una claim: las cinco partes y sus reglas de
// completitud. Nada de I/O; un fallo se convierte en ProvenanceError, nunca en un dato.
// Referencias:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/

import { assertValidProvenanceCard, isProvenanceCard } from './card.ts';
import { ProvenanceError } from './errors.ts';
import { CONTEXT_PARTS, type Claim, type ContextPart } from './types.ts';

const POLICY_EFFECTS: readonly string[] = ['allow', 'deny', 'require_approval'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIsoDate(value: unknown): boolean {
  if (!hasText(value)) return false;
  const text = value.trim();
  return ISO_DATE.test(text) && Number.isFinite(Date.parse(text));
}

function contextFields(claim: Claim): Record<string, unknown> | null {
  const context: unknown = claim?.context;
  return isRecord(context) ? context : null;
}

function semanticsComplete(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return hasText(value['meaning']) && hasText(value['task']);
}

function authorityComplete(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const level = value['level'];
  return hasText(value['basis']) && typeof level === 'number' && Number.isInteger(level) && level >= 0;
}

function policyComplete(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const effect = value['effect'];
  return hasText(value['rule']) && typeof effect === 'string' && POLICY_EFFECTS.includes(effect);
}

function freshnessComplete(value: unknown): boolean {
  if (!isRecord(value) || !isIsoDate(value['asOf'])) return false;
  const supersedes = value['supersedes'];
  return Array.isArray(supersedes) && supersedes.every((entry: unknown) => isIsoDate(entry));
}

function provenanceComplete(value: unknown): boolean {
  try {
    if (!isProvenanceCard(value)) return false;
    assertValidProvenanceCard(value);
    return true;
  } catch {
    return false;
  }
}

function claimId(claim: Claim): string {
  const id: unknown = claim?.id;
  return hasText(id) ? id.trim() : '(sin id)';
}

export function missingContextParts(claim: Claim): readonly ContextPart[] {
  const context = contextFields(claim);
  const incomplete = new Set<ContextPart>();
  if (!semanticsComplete(context?.['semantics'])) incomplete.add('semantics');
  if (!authorityComplete(context?.['authority'])) incomplete.add('authority');
  if (!policyComplete(context?.['policy'])) incomplete.add('policy');
  if (!freshnessComplete(context?.['freshness'])) incomplete.add('freshness');
  if (!provenanceComplete(context?.['provenance'])) incomplete.add('provenance');
  return CONTEXT_PARTS.filter((part) => incomplete.has(part));
}

export function hasAllContextParts(claim: Claim): boolean {
  return missingContextParts(claim).length === 0;
}

export function assertClaimContext(claim: Claim): void {
  const missing = missingContextParts(claim);
  if (missing.length === 0) return;
  throw new ProvenanceError(
    'invalid_context',
    `El contexto de la claim "${claimId(claim)}" está incompleto; faltan o están incompletas: ${missing.join(', ')}.`,
  );
}

export function assertValidClaim(claim: Claim): void {
  const invalid: string[] = [];
  if (!hasText(claim?.id)) invalid.push('id');
  if (!hasText(claim?.subject)) invalid.push('subject');
  if (!hasText(claim?.statement)) invalid.push('statement');
  if (invalid.length > 0) {
    throw new ProvenanceError(
      'invalid_claim',
      `La claim tiene campos vacíos o no válidos: ${invalid.join(', ')}.`,
    );
  }
  assertClaimContext(claim);
}
