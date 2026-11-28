// Filtros y reportes agregados sobre tarjetas y claims. La autorización es
// deny-by-default: un permiso no concedido explícitamente (o por prefijo con
// comodín) nunca habilita una tarjeta. La frescura se evalúa contra un instante
// de referencia, no contra el reloj del sistema, para que los tests sean
// deterministas y el reloj no pueda "viajar".

import { assertValidProvenanceCard } from './card.ts';
import { assertValidClaim } from './context.ts';
import { ProvenanceError } from './errors.ts';
import type { Claim, PolicyEffect, ProvenanceCard } from './types.ts';

export interface FreshnessQuery {
  readonly at: string | number;
  readonly maxAgeMs?: number;
}

export interface ClaimSummary {
  readonly count: number;
  readonly effects: Readonly<Record<PolicyEffect, number>>;
  readonly subjects: readonly string[];
  readonly minAuthority: number | null;
  readonly maxAuthority: number | null;
  readonly oldestAsOf: string | null;
  readonly newestAsOf: string | null;
}

export interface CardSummary {
  readonly count: number;
  readonly sources: readonly string[];
  readonly tools: readonly string[];
  readonly models: readonly string[];
  readonly sprites: readonly string[];
  readonly permissions: readonly string[];
  readonly earliestObservedAt: string | null;
  readonly latestObservedAt: string | null;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProvenanceError('invalid_option', `${field} debe ser texto no vacío`);
  }
  return value.trim();
}

function sortedUnique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

function referenceTime(at: string | number): number {
  const parsed = typeof at === 'number' ? at : Date.parse(text(at, 'at'));
  if (!Number.isFinite(parsed)) {
    throw new ProvenanceError('invalid_option', 'el instante de referencia no es válido');
  }
  return parsed;
}

export function permissionMatches(granted: string, required: string): boolean {
  const grantedText = text(granted, 'granted');
  const requiredText = text(required, 'required');
  if (requiredText === '*') return true;
  if (grantedText === '*' || grantedText === requiredText) return true;
  if (grantedText.endsWith(':*')) {
    return requiredText.startsWith(grantedText.slice(0, -1));
  }
  if (requiredText.endsWith(':*')) {
    return grantedText.startsWith(requiredText.slice(0, -1));
  }
  return false;
}

export function authorizeCard(card: ProvenanceCard, required: string): void {
  assertValidProvenanceCard(card);
  if (!permissionMatches(card.sprite.permission, required)) {
    throw new ProvenanceError(
      'permission_denied',
      `la tarjeta ${card.source.id} no tiene el permiso ${text(required, 'required')}`,
    );
  }
}

export function filterByPermission(
  cards: readonly ProvenanceCard[],
  required: string,
): readonly ProvenanceCard[] {
  if (!Array.isArray(cards)) throw new ProvenanceError('invalid_card', 'la lista de tarjetas no es válida');
  text(required, 'required');
  for (const card of cards) assertValidProvenanceCard(card);
  return cards.filter((card) => permissionMatches(card.sprite.permission, required));
}

export function isFreshAt(claim: Claim, query: FreshnessQuery): boolean {
  assertValidClaim(claim);
  const at = referenceTime(query === null || typeof query !== 'object' ? '' : query.at);
  const asOf = Date.parse(claim.context.freshness.asOf);
  if (asOf > at) return false;
  const maxAge = query.maxAgeMs;
  if (maxAge !== undefined) {
    if (!Number.isInteger(maxAge) || maxAge < 0) {
      throw new ProvenanceError('invalid_option', 'maxAgeMs debe ser un entero ≥ 0');
    }
    return at - asOf <= maxAge;
  }
  return true;
}

export function filterFreshClaims(claims: readonly Claim[], query: FreshnessQuery): readonly Claim[] {
  if (!Array.isArray(claims)) throw new ProvenanceError('invalid_claim', 'la lista de claims no es válida');
  referenceTime(query === null || typeof query !== 'object' ? '' : query.at);
  const fresh = claims.filter((claim) => isFreshAt(claim, query));
  return fresh.sort((a, b) => {
    const byDate = Date.parse(b.context.freshness.asOf) - Date.parse(a.context.freshness.asOf);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}

export function summarizeClaims(claims: readonly Claim[]): ClaimSummary {
  if (!Array.isArray(claims)) throw new ProvenanceError('invalid_claim', 'la lista de claims no es válida');
  for (const claim of claims) assertValidClaim(claim);
  const effects: Record<PolicyEffect, number> = { allow: 0, deny: 0, require_approval: 0 };
  const subjects: string[] = [];
  const dates: string[] = [];
  const levels: number[] = [];
  for (const claim of claims) {
    const effect = claim.context.policy.effect as PolicyEffect;
    effects[effect] += 1;
    subjects.push(claim.subject);
    dates.push(claim.context.freshness.asOf);
    levels.push(claim.context.authority.level);
  }
  dates.sort();
  return {
    count: claims.length,
    effects,
    subjects: sortedUnique(subjects),
    minAuthority: levels.length === 0 ? null : Math.min(...levels),
    maxAuthority: levels.length === 0 ? null : Math.max(...levels),
    oldestAsOf: dates[0] ?? null,
    newestAsOf: dates[dates.length - 1] ?? null,
  };
}

export function summarizeCards(cards: readonly ProvenanceCard[]): CardSummary {
  if (!Array.isArray(cards)) throw new ProvenanceError('invalid_card', 'la lista de tarjetas no es válida');
  for (const card of cards) assertValidProvenanceCard(card);
  const sources: string[] = [];
  const tools: string[] = [];
  const models: string[] = [];
  const sprites: string[] = [];
  const permissions: string[] = [];
  const dates: string[] = [];
  for (const card of cards) {
    sources.push(`${card.source.id}@${card.source.sha1}`);
    tools.push(card.toolRun.tool);
    models.push(card.toolRun.model);
    sprites.push(card.sprite.sprite);
    permissions.push(card.sprite.permission);
    dates.push(card.observedAt);
  }
  dates.sort();
  return {
    count: cards.length,
    sources: sortedUnique(sources),
    tools: sortedUnique(tools),
    models: sortedUnique(models),
    sprites: sortedUnique(sprites),
    permissions: sortedUnique(permissions),
    earliestObservedAt: dates[0] ?? null,
    latestObservedAt: dates[dates.length - 1] ?? null,
  };
}

export function renderClaimSummaryText(summary: ClaimSummary): string {
  return [
    `Claims: ${summary.count}`,
    `Política: allow=${summary.effects.allow}, deny=${summary.effects.deny}, require_approval=${summary.effects.require_approval}`,
    `Autoridad: ${summary.minAuthority ?? 'n/d'} .. ${summary.maxAuthority ?? 'n/d'}`,
    `Frescura: ${summary.oldestAsOf ?? 'n/d'} .. ${summary.newestAsOf ?? 'n/d'}`,
    `Temas (${summary.subjects.length}): ${summary.subjects.join(', ') || 'ninguno'}`,
  ].join('\n');
}

export function renderCardSummaryText(summary: CardSummary): string {
  return [
    `Tarjetas: ${summary.count}`,
    `Fuentes (${summary.sources.length}): ${summary.sources.join(', ') || 'ninguna'}`,
    `Herramientas (${summary.tools.length}): ${summary.tools.join(', ') || 'ninguna'}`,
    `Modelos (${summary.models.length}): ${summary.models.join(', ') || 'ninguno'}`,
    `Sprites (${summary.sprites.length}): ${summary.sprites.join(', ') || 'ninguno'}`,
    `Permisos (${summary.permissions.length}): ${summary.permissions.join(', ') || 'ninguno'}`,
    `Observadas: ${summary.earliestObservedAt ?? 'n/d'} .. ${summary.latestObservedAt ?? 'n/d'}`,
  ].join('\n');
}
