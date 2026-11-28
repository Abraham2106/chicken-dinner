import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CuratedMemoryError } from '../src/errors.ts';
import { analyzeLineage, applyLineage, clearReview } from '../src/lineage.ts';
import type { MemoryRecord, SourceRef, StoredState } from '../src/types.ts';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const NOW = '2026-11-27T00:00:00.000Z';

function source(id: string, sha1: string): SourceRef {
  return { id, sha1 };
}

function rec(id: string, sources: readonly SourceRef[], overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id,
    kind: 'hecho',
    statement: `Hecho ${id}`,
    sources,
    approvedBy: 'ana',
    date: NOW,
    version: 1,
    status: 'activa',
    uses: 0,
    hits: 0,
    ...overrides,
  };
}

function state(records: readonly MemoryRecord[]): StoredState {
  return { schema: 1, dailyLog: [], records };
}

test('un sha1 cambiado marca solo a los registros que citan esa fuente', () => {
  const original = state([rec('r1', [source('s1', SHA_A)]), rec('r2', [source('s2', SHA_A)])]);
  const report = analyzeLineage(original.records, [{ id: 's1', sha1: SHA_B }, { id: 's2', sha1: SHA_A }], NOW);

  assert.equal(report.checkedAt, NOW);
  assert.equal(report.changes.length, 1);
  assert.equal(report.changes[0]?.sourceId, 's1');
  assert.equal(report.changes[0]?.observed, SHA_B);
  assert.deepEqual(report.changes[0]?.recordIds, ['r1']);

  const result = applyLineage(original, report);
  assert.deepEqual(result.markedIds, ['r1']);
  assert.equal(result.state.records[0]?.review?.reason, 'sha1 de fuente cambiado');
  assert.equal(result.state.records[0]?.review?.since, NOW);
  assert.deepEqual(result.state.records[0]?.review?.details, [
    { sourceId: 's1', expected: SHA_A, observed: SHA_B },
  ]);
  assert.equal(result.state.records[1]?.review, undefined);
  assert.equal(original.records[0]?.review, undefined);
  assert.notEqual(result.state, original);
});

test('una fuente ausente se reporta con observed null', () => {
  const original = state([rec('r1', [source('s1', SHA_A)])]);
  const report = analyzeLineage(original.records, [], NOW);
  assert.equal(report.changes[0]?.observed, null);

  const result = applyLineage(original, report);
  assert.deepEqual(result.markedIds, ['r1']);
  assert.equal(result.state.records[0]?.review?.reason, 'fuente no disponible');
  assert.deepEqual(result.state.records[0]?.review?.details, [
    { sourceId: 's1', expected: SHA_A, observed: null },
  ]);
});

test('varios registros que citan la misma fuente se agrupan sin duplicados', () => {
  const original = state([
    rec('r2', [source('s1', SHA_A), source('s1', SHA_A)]),
    rec('r1', [source('s1', SHA_A)]),
  ]);
  const report = analyzeLineage(original.records, [{ id: 's1', sha1: SHA_B }], NOW);
  assert.equal(report.changes.length, 1);
  assert.deepEqual(report.changes[0]?.recordIds, ['r1', 'r2']);

  const result = applyLineage(original, report);
  assert.deepEqual(result.markedIds, ['r1', 'r2']);
  assert.ok(result.state.records.every((item) => item.review !== undefined));
});

test('los registros históricos se ignoran', () => {
  const original = state([
    rec('old', [source('s1', SHA_A)], { status: 'reemplazada' }),
    rec('gone', [source('s1', SHA_A)], { status: 'deprecada' }),
  ]);
  const report = analyzeLineage(original.records, [{ id: 's1', sha1: SHA_B }], NOW);
  assert.deepEqual(report.changes, []);
  const result = applyLineage(original, report);
  assert.deepEqual(result.markedIds, []);
  assert.deepEqual(result.state, original);
  assert.notEqual(result.state, original);
});

test('sin cambios el estado se clona y no se marca nada', () => {
  const original = state([rec('r1', [source('s1', SHA_A)])]);
  const report = analyzeLineage(original.records, [{ id: 's1', sha1: SHA_A }], NOW);
  assert.deepEqual(report.changes, []);
  const result = applyLineage(original, report);
  assert.deepEqual(result.markedIds, []);
  assert.deepEqual(result.state, original);
  assert.notEqual(result.state, original);
  assert.notEqual(result.state.records, original.records);
});

test('applyLineage conserva markers previos en registros no afectados', () => {
  const marker = { reason: 'previo', since: '2026-01-01T00:00:00.000Z', details: [] };
  const original = state([
    rec('r1', [source('s1', SHA_A)], { review: marker }),
    rec('r2', [source('s2', SHA_A)]),
  ]);
  const report = analyzeLineage(original.records, [
    { id: 's1', sha1: SHA_A },
    { id: 's2', sha1: SHA_B },
  ], NOW);
  const result = applyLineage(original, report);
  assert.deepEqual(result.state.records[0]?.review, marker);
  assert.equal(result.state.records[1]?.review?.reason, 'sha1 de fuente cambiado');
  assert.deepEqual(result.markedIds, ['r2']);
});

test('un registro con dos fuentes cambiadas acumula todos los details', () => {
  const original = state([rec('r1', [source('s1', SHA_A), source('s2', SHA_A)])]);
  const report = analyzeLineage(original.records, [{ id: 's1', sha1: SHA_B }], NOW);
  const result = applyLineage(original, report);
  assert.equal(result.state.records[0]?.review?.details.length, 2);
  assert.deepEqual(result.state.records[0]?.review?.details, [
    { sourceId: 's1', expected: SHA_A, observed: SHA_B },
    { sourceId: 's2', expected: SHA_A, observed: null },
  ]);
});

test('clearReview quita el marker, clona y falla con not_found', () => {
  const withMarker = state([
    rec('r1', [source('s1', SHA_A)], {
      review: { reason: 'previo', since: NOW, details: [{ sourceId: 's1', expected: SHA_A, observed: SHA_B }] },
    }),
  ]);
  const cleared = clearReview(withMarker, 'r1');
  assert.equal(cleared.records[0]?.review, undefined);
  assert.notEqual(cleared, withMarker);
  assert.ok(withMarker.records[0]?.review !== undefined);

  const noMarker = state([rec('r1', [source('s1', SHA_A)])]);
  assert.deepEqual(clearReview(noMarker, 'r1'), noMarker);
  assert.notEqual(clearReview(noMarker, 'r1'), noMarker);
  assert.throws(
    () => clearReview(noMarker, 'desconocido'),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'not_found',
  );
});
