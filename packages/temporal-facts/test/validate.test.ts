// Validación estructural y errores tipados, sin depender de adapters.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTemporalFactsError, TemporalFactsError } from '../src/errors.ts';
import {
  assertConfidence,
  assertIso,
  assertSources,
  assertValidFact,
  assertValidState,
  cloneState,
} from '../src/validate.ts';
import { sampleInput, START } from './contract.ts';

test('validación: assertIso exige forma UTC canónica y fecha real', () => {
  assert.equal(assertIso(START, 'fecha'), START);
  for (const bad of ['ayer', '2026-13-01T00:00:00.000Z', '2026-02-30T00:00:00.000Z', '2026-11-01T00:00:00Z', 42]) {
    assert.throws(
      () => assertIso(bad, 'fecha'),
      (error: unknown) => isTemporalFactsError(error, 'invalid_fact'),
    );
  }
  assert.throws(
    () => assertIso('mal', 'asOf', 'invalid_query'),
    (error: unknown) => isTemporalFactsError(error, 'invalid_query'),
  );
});

test('validación: confidence y fuentes citadas', () => {
  assert.equal(assertConfidence(0), 0);
  assert.equal(assertConfidence(1), 1);
  for (const bad of [-1, 2, Number.NaN, Number.POSITIVE_INFINITY, '0.5']) {
    assert.throws(() => assertConfidence(bad));
  }
  assert.deepEqual(assertSources([{ id: 'a', label: 'A', url: 'https://example.test/a' }]), [
    { id: 'a', label: 'A', url: 'https://example.test/a' },
  ]);
  assert.throws(() => assertSources([]));
  assert.throws(() => assertSources([{ id: 'a' }]));
});

test('validación: assertValidFact comprueba invariantes del hecho', () => {
  const fact = assertValidFact({
    id: 'x',
    subject: 'cena',
    statement: 'pollo',
    sources: [{ id: 's', label: 'S' }],
    confidence: 0.7,
    validFrom: START,
    recordedAt: START,
    status: 'vigente',
    version: 1,
    supersedes: [],
    tags: [],
  });
  assert.equal(fact.id, 'x');

  assert.throws(
    () => assertValidFact({ id: 'x', subject: 'cena', statement: 'pollo', sources: [], confidence: 0.7, validFrom: START, recordedAt: START, status: 'vigente', version: 1, supersedes: [], tags: [] }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
  assert.throws(
    () => assertValidFact({ id: 'x', subject: 'cena', statement: 'pollo', sources: [{ id: 's', label: 'S' }], confidence: 0.7, validFrom: START, validUntil: START, recordedAt: START, status: 'vigente', version: 1, supersedes: [], tags: [] }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
  assert.throws(
    () => assertValidFact({ id: 'x', subject: 'cena', statement: 'pollo', sources: [{ id: 's', label: 'S' }], confidence: 0.7, validFrom: START, recordedAt: START, status: 'deprecado', version: 2, supersedes: [], tags: [] }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
});

test('validación: assertValidState detecta esquema, ids duplicados y hechos inválidos', () => {
  assert.deepEqual(assertValidState({ schema: 1, facts: [] }), { schema: 1, facts: [] });
  assert.throws(
    () => assertValidState({ schema: 2, facts: [] }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
  assert.throws(
    () => assertValidState({ schema: 1, facts: 'no-lista' }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
  assert.throws(
    () => assertValidState(null),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
  assert.throws(
    () => assertValidState({ schema: 1, facts: [{ id: 'x' }, { id: 'x' }] }),
    (error: unknown) => isTemporalFactsError(error, 'corrupt'),
  );
});

test('validación: cloneState aísla fuentes, listas y hechos', () => {
  const fact = {
    id: 'x',
    subject: 'cena',
    statement: 'pollo',
    sources: [{ id: 's', label: 'S' }],
    confidence: 0.7,
    validFrom: START,
    recordedAt: START,
    status: 'vigente' as const,
    version: 1,
    supersedes: ['anterior'],
    tags: ['menu'],
  };
  const state = assertValidState({ schema: 1, facts: [fact] });
  const copy = cloneState(state);
  const mutable = copy as unknown as { facts: { statement: string; sources: { label: string }[]; tags: string[] }[] };
  mutable.facts[0]!.statement = 'otro';
  mutable.facts[0]!.sources[0]!.label = 'otra';
  mutable.facts[0]!.tags.push('otro');
  assert.equal(state.facts[0]?.statement, 'pollo');
  assert.equal(state.facts[0]?.sources[0]?.label, 'S');
  assert.deepEqual(state.facts[0]?.tags, ['menu']);
});

test('errores: TemporalFactsError conserva código, causa y status', () => {
  const cause = new Error('origen');
  const error = new TemporalFactsError('transport', 'fallo', { cause, status: 503 });
  assert.equal(error.name, 'TemporalFactsError');
  assert.equal(error.code, 'transport');
  assert.equal(error.status, 503);
  assert.equal(error.cause, cause);
  assert.equal(isTemporalFactsError(error, 'corrupt'), false);
  assert.equal(isTemporalFactsError(error, 'transport'), true);
  assert.equal(isTemporalFactsError(cause), false);
});

test('validación: un input válido pasa por assertValidFact sin perder campos', () => {
  const input = sampleInput({ id: 'f', validUntil: '2026-12-01T00:00:00.000Z', tags: ['x'] });
  const fact = assertValidFact({
    ...input,
    supersedes: input.supersedes ?? [],
    recordedAt: START,
    status: 'vigente',
    version: 1,
  });
  assert.equal(fact.validUntil, '2026-12-01T00:00:00.000Z');
  assert.deepEqual(fact.tags, ['x']);
  assert.deepEqual(fact.sources, input.sources);
});
