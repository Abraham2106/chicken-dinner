import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CuratedMemoryError } from '../src/errors.ts';
import { dailyLogWeight, renderMarkdown } from '../src/markdown.ts';
import type { DailyLogEntry, MemoryRecord, SourceRef, StoredState } from '../src/types.ts';

const SHA_A = 'a'.repeat(40);
const DAY = 86_400_000;
const NOW = '2026-11-27T00:00:00.000Z';
const WEEK_AGO = new Date(Date.parse(NOW) - 7 * DAY).toISOString();

function source(id = 's1', sha1 = SHA_A): SourceRef {
  return { id, sha1 };
}

function rec(id: string, statement: string, overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id,
    kind: 'hecho',
    statement,
    sources: [source()],
    approvedBy: 'ana',
    date: NOW,
    version: 3,
    status: 'activa',
    uses: 4,
    hits: 3,
    ...overrides,
  };
}

function log(id: string, text: string, overrides: Partial<DailyLogEntry> = {}): DailyLogEntry {
  return { id, date: WEEK_AGO, text, sources: [source()], ...overrides };
}

function state(records: readonly MemoryRecord[], dailyLog: readonly DailyLogEntry[] = []): StoredState {
  return { schema: 1, dailyLog, records };
}

test('el markdown incluye secciones, campos y la marca de revisión', () => {
  const reviewed = rec('r1', 'Hecho revisado', {
    review: {
      reason: 'sha1 de fuente cambiado',
      since: NOW,
      details: [{ sourceId: 's1', expected: SHA_A, observed: 'b'.repeat(40) }],
    },
  });
  const historical = rec('r2', 'Hecho viejo', {
    status: 'deprecada',
    supersedes: 'r0',
    deprecationReason: 'ya no aplica',
  });
  const markdown = renderMarkdown(state([reviewed, historical], [log('l1', 'Nota diaria')]), {
    now: NOW,
  });

  assert.ok(markdown.startsWith('# Memoria curada\n'));
  assert.ok(markdown.includes('## Activas'));
  assert.ok(markdown.includes('## Histórico'));
  assert.ok(markdown.includes('## Log diario'));
  assert.ok(markdown.includes('- **[hecho] Hecho revisado**'));
  assert.ok(markdown.includes('  - id: r1'));
  assert.ok(markdown.includes('  - v3'));
  assert.ok(markdown.includes('  - Usos: 4'));
  assert.ok(markdown.includes('  - Aciertos: 3'));
  assert.ok(markdown.includes('  - fiabilidad: 75%'));
  assert.ok(markdown.includes(`  - fuente: s1 / ${SHA_A}`));
  assert.ok(markdown.includes('  - AVISO DE REVISIÓN: sha1 de fuente cambiado'));
  assert.ok(markdown.includes('esperado ' + SHA_A));
  assert.ok(markdown.includes('estado: deprecada'));
  assert.ok(markdown.includes('supersedes: r0'));
  assert.ok(markdown.includes('motivo de deprecación: ya no aplica'));
  assert.ok(markdown.includes('[peso 0.50] Nota diaria'));
  assert.equal(markdown, renderMarkdown(state([reviewed, historical], [log('l1', 'Nota diaria')]), { now: NOW }));
});

test('el texto libre se escapa para no romper el markdown', () => {
  const problematic = 'a|b[c]*d`e\nf';
  const markdown = renderMarkdown(state([rec('r1', problematic)]), { now: NOW });
  assert.ok(markdown.includes('a\\|b'));
  assert.ok(markdown.includes('\\[c\\]'));
  assert.ok(markdown.includes('\\*d'));
  assert.ok(markdown.includes('\\`e'));
  assert.ok(markdown.includes('\\nf'));
});

test('los pesos del log decayan y el reloj invertido da 1', () => {
  const entry = log('l1', 'Nota', { date: WEEK_AGO });
  assert.equal(dailyLogWeight(entry, NOW), 0.5);
  assert.equal(dailyLogWeight(entry, new Date(Date.parse(WEEK_AGO) + 14 * DAY).toISOString()), 0.25);
  assert.equal(dailyLogWeight(entry, new Date(Date.parse(WEEK_AGO) - DAY).toISOString()), 1);
  assert.equal(dailyLogWeight(entry, NOW, 14), Math.sqrt(0.5));
  assert.throws(
    () => dailyLogWeight(entry, NOW, 0),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_option',
  );
  assert.throws(
    () => dailyLogWeight(entry, NOW, -7),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_option',
  );
  assert.throws(
    () => renderMarkdown(state([]), { halfLifeDays: 0, includeDailyLog: false }),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_option',
  );
  assert.throws(
    () => renderMarkdown(state([]), { sort: 'otro' as 'recency' }),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_option',
  );
});

test('el orden por recency y por reliability es descendente', () => {
  const records = [
    rec('old', 'Mas antiguo', { date: '2026-01-01T00:00:00.000Z', uses: 0, hits: 0 }),
    rec('low', 'Baja fiabilidad', { uses: 10, hits: 1 }),
    rec('high', 'Alta fiabilidad', { uses: 2, hits: 1, date: '2026-01-01T00:00:00.000Z' }),
  ];
  const byRecency = renderMarkdown(state(records), { now: NOW });
  assert.ok(byRecency.indexOf('Baja fiabilidad') < byRecency.indexOf('Mas antiguo'));
  assert.ok(byRecency.indexOf('Mas antiguo') < byRecency.indexOf('Alta fiabilidad'));

  const byReliability = renderMarkdown(state(records), { now: NOW, sort: 'reliability' });
  assert.ok(byReliability.indexOf('Alta fiabilidad') < byReliability.indexOf('Baja fiabilidad'));
  assert.ok(byReliability.indexOf('Baja fiabilidad') < byReliability.indexOf('Mas antiguo'));
});

test('las secciones opcionales se omiten y los vacíos se marcan', () => {
  const minimal = renderMarkdown(state([]), { now: NOW, includeInactive: false, includeDailyLog: false });
  assert.ok(minimal.includes('- (ninguna)'));
  assert.ok(!minimal.includes('## Histórico'));
  assert.ok(!minimal.includes('## Log diario'));
  assert.ok(!renderMarkdown(state([rec('r1', 'x')]), { now: NOW, includeInactive: false }).includes('## Histórico'));
});
