// Linaje por sha1: detecta fuentes cambiadas o ausentes y marca solo los
// registros activos que las citan, sin tocar el estado de entrada.

import { CuratedMemoryError } from './errors.ts';
import { cloneState } from './schema.ts';
import type { MemoryRecord, ReviewDetail, StoredState } from './types.ts';

export interface ObservedSource {
  readonly id: string;
  readonly sha1: string;
}

export interface LineageChange {
  readonly sourceId: string;
  readonly expected: string;
  readonly observed: string | null;
  readonly recordIds: readonly string[];
}

export interface LineageReport {
  readonly checkedAt: string;
  readonly changes: readonly LineageChange[];
}

interface PendingChange {
  readonly sourceId: string;
  readonly expected: string;
  readonly observed: string | null;
}

function groupKey(sourceId: string, expected: string): string {
  return `${sourceId}\u0000${expected}`;
}

export function analyzeLineage(
  records: readonly MemoryRecord[],
  observed: readonly ObservedSource[],
  now: string,
): LineageReport {
  const observedBySource = new Map<string, string>();
  for (const source of observed) {
    if (!observedBySource.has(source.id)) {
      observedBySource.set(source.id, source.sha1);
    }
  }

  const recordsBySource = new Map<string, string[]>();
  const pending = new Map<string, PendingChange>();

  for (const record of records) {
    if (record.status !== 'activa') {
      continue;
    }
    const citedInThisRecord = new Set<string>();
    for (const source of record.sources) {
      if (citedInThisRecord.has(source.id)) {
        continue;
      }
      citedInThisRecord.add(source.id);

      const ids = recordsBySource.get(source.id) ?? [];
      if (!ids.includes(record.id)) {
        ids.push(record.id);
      }
      recordsBySource.set(source.id, ids);

      const observedSha1: string | null = observedBySource.has(source.id)
        ? observedBySource.get(source.id) ?? null
        : null;
      if (observedSha1 === source.sha1) {
        continue;
      }
      const key = groupKey(source.id, source.sha1);
      if (!pending.has(key)) {
        pending.set(key, { sourceId: source.id, expected: source.sha1, observed: observedSha1 });
      }
    }
  }

  const changes: LineageChange[] = [...pending.values()]
    .map((change) => ({
      sourceId: change.sourceId,
      expected: change.expected,
      observed: change.observed,
      recordIds: [...(recordsBySource.get(change.sourceId) ?? [])].sort(),
    }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.expected.localeCompare(b.expected));

  return { checkedAt: now, changes };
}

export function applyLineage(
  state: StoredState,
  report: LineageReport,
): { readonly state: StoredState; readonly markedIds: readonly string[] } {
  const cloned = cloneState(state);
  const detailsById = new Map<string, ReviewDetail[]>();

  for (const change of report.changes) {
    const detail: ReviewDetail = {
      sourceId: change.sourceId,
      expected: change.expected,
      observed: change.observed,
    };
    for (const id of change.recordIds) {
      const details = detailsById.get(id) ?? [];
      const alreadyPresent = details.some((item) =>
        item.sourceId === detail.sourceId && item.expected === detail.expected && item.observed === detail.observed,
      );
      if (!alreadyPresent) {
        details.push(detail);
      }
      detailsById.set(id, details);
    }
  }

  const markedIds: string[] = [];
  const records = cloned.records.map((record) => {
    const details = detailsById.get(record.id);
    if (details === undefined || record.status !== 'activa') {
      return record;
    }
    markedIds.push(record.id);
    const reason = details.some((item) => item.observed !== null)
      ? 'sha1 de fuente cambiado'
      : 'fuente no disponible';
    return { ...record, review: { reason, since: report.checkedAt, details } };
  });

  return { state: { ...cloned, records }, markedIds: markedIds.sort() };
}

export function clearReview(state: StoredState, id: string): StoredState {
  const cloned = cloneState(state);
  const index = cloned.records.findIndex((record) => record.id === id);
  if (index < 0) {
    throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
  }
  const record = cloned.records[index];
  if (record === undefined || record.review === undefined) {
    return cloned;
  }
  const { review: _review, ...withoutReview } = record;
  const records = [...cloned.records];
  records[index] = withoutReview;
  return { ...cloned, records };
}
