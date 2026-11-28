import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CuratedMemoryError } from '../src/errors.ts';
import {
  DEFAULT_ENTRY_GATE,
  DEFAULT_EXIT_GATE,
  requireCitationExitGate,
  requireEvidenceEntryGate,
} from '../src/gates.ts';
import type { EntryInput, GateResult, MemoryRecord, SourceRef } from '../src/types.ts';

const SHA1 = 'a'.repeat(40);

function source(id = 's1', sha1 = SHA1): SourceRef {
  return { id, sha1 };
}

function entryInput(overrides: Partial<EntryInput> = {}): EntryInput {
  return {
    kind: 'hecho',
    statement: 'El cielo es azul',
    sources: [source()],
    approvedBy: 'ana',
    now: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'r1',
    kind: 'hecho',
    statement: 'El cielo es azul',
    sources: [source()],
    approvedBy: 'ana',
    date: '2026-11-27T00:00:00.000Z',
    version: 1,
    status: 'activa',
    uses: 4,
    hits: 3,
    ...overrides,
  };
}

function denial(result: GateResult | Promise<GateResult>, keyword: string): void {
  assert.ok(!(result instanceof Promise));
  assert.equal(result.ok, false);
  assert.ok(result.reason?.includes(keyword), `La razón "${result.reason}" debe contener "${keyword}"`);
}

test('la puerta de entrada acepta una propuesta con evidencia suficiente', () => {
  const result = requireEvidenceEntryGate().evaluate(entryInput());
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(DEFAULT_ENTRY_GATE.evaluate(entryInput()), { ok: true });
});

test('la puerta de entrada rechaza por decisión, sin lanzar excepción', () => {
  const gate = requireEvidenceEntryGate();
  assert.doesNotThrow(() => gate.evaluate(entryInput({ statement: '   ' })));
  denial(gate.evaluate(entryInput({ statement: '   ' })), 'enunciado');
  denial(gate.evaluate(entryInput({ sources: [] })), 'fuentes');
  denial(gate.evaluate(entryInput({ sources: [source('', SHA1)] })), 'id');
  denial(gate.evaluate(entryInput({ sources: [source('s1', '')] })), 'sha1');
  denial(gate.evaluate(entryInput({ approvedBy: '   ' })), 'aprobador');
});

test('la puerta de entrada respeta minSources y requireApprover', () => {
  const gate = requireEvidenceEntryGate({ minSources: 2, requireApprover: false });
  denial(gate.evaluate(entryInput()), 'fuentes');
  const accepted = gate.evaluate(entryInput({
    sources: [source('s1'), source('s2')],
    approvedBy: '',
  }));
  assert.deepEqual(accepted, { ok: true });
});

test('la puerta de entrada lanza CuratedMemoryError ante datos mal formados', () => {
  const gate = requireEvidenceEntryGate();
  assert.throws(
    () => gate.evaluate(entryInput({ sources: undefined as unknown as readonly SourceRef[] })),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_record',
  );
  assert.throws(
    () => requireEvidenceEntryGate({ minSources: -1 }),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_option',
  );
});

test('la puerta de salida acepta un registro activo citado', () => {
  assert.deepEqual(DEFAULT_EXIT_GATE.evaluate({ record: record(), now: '2026-11-27T00:00:00.000Z' }), { ok: true });
});

test('la puerta de salida rechaza inactivo, revisión y falta de citas', () => {
  const gate = requireCitationExitGate();
  denial(gate.evaluate({ record: record({ status: 'reemplazada' }), now: '2026-11-27T00:00:00.000Z' }), 'activo');
  denial(
    gate.evaluate({
      record: record({ review: { reason: 'sha1', since: '2026-11-27T00:00:00.000Z', details: [] } }),
      now: '2026-11-27T00:00:00.000Z',
    }),
    'revisión',
  );
  denial(gate.evaluate({ record: record({ statement: '' }), now: '2026-11-27T00:00:00.000Z' }), 'enunciado');
  denial(
    gate.evaluate({ record: record({ sources: [source('s1', '')] }), now: '2026-11-27T00:00:00.000Z' }),
    'fuentes válidas',
  );
});

test('la puerta de salida respeta sus opciones sin convertir decisiones en errores', () => {
  const gate = requireCitationExitGate({ requireActive: false, blockOnReview: false, minSources: 0 });
  assert.doesNotThrow(() => gate.evaluate({ record: record({ status: 'deprecada' }), now: '2026-11-27T00:00:00.000Z' }));
  assert.deepEqual(
    gate.evaluate({
      record: record({
        status: 'deprecada',
        sources: [],
        review: { reason: 'sha1', since: '2026-11-27T00:00:00.000Z', details: [] },
      }),
      now: '2026-11-27T00:00:00.000Z',
    }),
    { ok: true },
  );
  assert.throws(
    () => gate.evaluate({ record: record({ sources: undefined as unknown as readonly SourceRef[] }), now: 'x' }),
    (error: unknown) => error instanceof CuratedMemoryError && error.code === 'invalid_record',
  );
});
