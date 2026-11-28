// Resolución pura de contradicciones entre claims: gana la más reciente y se dice;
// si la más reciente tiene menos autoridad que otra fuente, se pide decisión humana.
// Referencias:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/

import { renderCardText } from './card.ts';
import { assertValidClaim } from './context.ts';
import { ProvenanceError } from './errors.ts';
import type { Claim } from './types.ts';

export type Resolution =
  | { readonly kind: 'resolved'; readonly winner: Claim; readonly reason: string; readonly superseded: readonly Claim[] }
  | { readonly kind: 'ask'; readonly candidates: readonly Claim[]; readonly reason: string };

function normalize(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function claimId(claim: Claim): string {
  const id: unknown = claim?.id;
  return typeof id === 'string' && id.trim().length > 0 ? id.trim() : '(sin id)';
}

function timestampOf(claim: Claim): number {
  const asOf: unknown = claim?.context?.freshness?.asOf;
  const parsed = typeof asOf === 'string' ? Date.parse(asOf) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    throw new ProvenanceError('invalid_conflict', `La claim "${claimId(claim)}" no tiene una fecha asOf válida.`);
  }
  return parsed;
}

function authorityOf(claim: Claim): number {
  const level: unknown = claim?.context?.authority?.level;
  return typeof level === 'number' && Number.isFinite(level) ? level : 0;
}

function compareForWinner(a: Claim, b: Claim): number {
  const byDate = timestampOf(b) - timestampOf(a);
  if (byDate !== 0) return byDate;
  const byAuthority = authorityOf(b) - authorityOf(a);
  if (byAuthority !== 0) return byAuthority;
  const idA = claimId(a);
  const idB = claimId(b);
  return idA < idB ? -1 : idA > idB ? 1 : 0;
}

function tieNote(winner: Claim, runnerUp: Claim | undefined): string {
  if (runnerUp === undefined || timestampOf(winner) !== timestampOf(runnerUp)) return '';
  const winnerLevel = authorityOf(winner);
  const otherLevel = authorityOf(runnerUp);
  if (winnerLevel !== otherLevel) {
    return ` Desempate por autoridad: empatan en fecha, gana el nivel ${winnerLevel} frente a ${otherLevel}.`;
  }
  return ` Desempate por id: empatan en fecha y autoridad, gana "${claimId(winner)}" frente a "${claimId(runnerUp)}".`;
}

export function claimsConflict(a: Claim, b: Claim): boolean {
  return normalize(a?.subject) === normalize(b?.subject) && normalize(a?.statement) !== normalize(b?.statement);
}

export function resolveConflict(claims: readonly Claim[]): Resolution {
  if (!Array.isArray(claims) || claims.length === 0) {
    throw new ProvenanceError('invalid_conflict', 'No hay claims que resolver: se necesita al menos una fuente.');
  }
  for (const claim of claims) assertValidClaim(claim);

  if (claims.length === 1) {
    const only = claims[0];
    if (only === undefined) {
      throw new ProvenanceError('invalid_conflict', 'No se pudo leer la única fuente.');
    }
    return {
      kind: 'resolved',
      winner: only,
      reason: `Es la única fuente (id "${claimId(only)}"): "${only.statement}". No hay contradicción que resolver.`,
      superseded: [],
    };
  }

  const ordered = [...claims].sort(compareForWinner);
  const winner = ordered[0];
  if (winner === undefined) {
    throw new ProvenanceError('invalid_conflict', 'No se pudo determinar la fuente ganadora.');
  }

  let maxAuthority = Number.NEGATIVE_INFINITY;
  for (const claim of claims) {
    const level = authorityOf(claim);
    if (level > maxAuthority) maxAuthority = level;
  }

  const winnerLevel = authorityOf(winner);
  if (winnerLevel < maxAuthority) {
    return {
      kind: 'ask',
      candidates: [...claims],
      reason: `La fuente más reciente (id "${claimId(winner)}", ${winner.context.freshness.asOf}) tiene autoridad ${winnerLevel}, pero hay una fuente con autoridad ${maxAuthority}. Se requiere decisión humana para elegir entre las ${claims.length} fuentes.`,
    };
  }

  const superseded = ordered.slice(1);
  const reason =
    `Gana la más reciente (${winner.context.freshness.asOf}): "${winner.statement}". ` +
    `Se descartan ${superseded.length} fuentes anteriores.${tieNote(winner, ordered[1])}`;
  return { kind: 'resolved', winner, reason, superseded };
}

export function renderResolutionText(resolution: Resolution): string {
  if (resolution.kind === 'resolved') {
    return `${resolution.reason}\nTarjeta del ganador (${claimId(resolution.winner)}):\n${renderCardText(resolution.winner.context.provenance)}`;
  }
  return `${resolution.reason}\nCandidatos: ${resolution.candidates.map((candidate) => claimId(candidate)).join(', ')}`;
}
