// Diff entre dos instantes: altas, bajas y cambios de hechos ya reconstruidos.
// La comparación usa instantáneas inmutables; nunca modifica el presente.

import type { Fact, FactChange, FactDiff } from './types.ts';

const COMPARED_FIELDS = [
  'subject',
  'statement',
  'sources',
  'confidence',
  'validFrom',
  'validUntil',
  'recordedAt',
  'status',
  'version',
  'endedAt',
  'deprecationReason',
  'supersedes',
  'supersededBy',
  'tags',
] as const;

function fieldValue(fact: Fact, field: (typeof COMPARED_FIELDS)[number]): string {
  const value: unknown = fact[field];
  return JSON.stringify(value ?? null);
}

export function changedFields(before: Fact, after: Fact): readonly string[] {
  return COMPARED_FIELDS.filter((field) => fieldValue(before, field) !== fieldValue(after, field));
}

const CONTENT_FIELDS: readonly string[] = [
  'subject',
  'statement',
  'sources',
  'confidence',
  'validFrom',
  'validUntil',
];

/** Campos que importan al reportar un cambio de contenido (no metadatos). */
export function contentChanges(before: Fact, after: Fact): readonly string[] {
  return changedFields(before, after).filter((field) => CONTENT_FIELDS.includes(field));
}

function byId(facts: readonly Fact[]): Map<string, Fact> {
  return new Map(facts.map((fact) => [fact.id, fact]));
}

function sorted<T>(items: readonly T[], key: (item: T) => string): readonly T[] {
  return [...items].sort((left, right) => {
    const a = key(left);
    const b = key(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/**
 * Construye el diff a partir de dos instantáneas. `added` son altas, `removed`
 * bajas y `changed` hechos presentes en ambas con algún campo distinto.
 */
export function buildDiff(
  before: readonly Fact[],
  after: readonly Fact[],
  from: string,
  to: string,
  atFrom?: string,
  atTo?: string,
): FactDiff {
  const left = byId(before);
  const right = byId(after);

  const added = sorted(
    after.filter((fact) => !left.has(fact.id)),
    (fact) => `${fact.recordedAt}|${fact.id}`,
  );
  const removed = sorted(
    before.filter((fact) => !right.has(fact.id)),
    (fact) => `${fact.recordedAt}|${fact.id}`,
  );
  const changed: FactChange[] = [];
  for (const [id, prior] of left) {
    const later = right.get(id);
    if (later === undefined) continue;
    const fields = changedFields(prior, later);
    if (fields.length > 0) changed.push({ id, before: prior, after: later, fields });
  }

  return {
    from,
    to,
    ...(atFrom === undefined ? {} : { atFrom }),
    ...(atTo === undefined ? {} : { atTo }),
    added,
    removed,
    changed: sorted(changed, (change) => change.id),
  };
}
