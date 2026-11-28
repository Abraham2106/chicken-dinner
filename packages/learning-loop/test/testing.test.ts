// Pruebas de los fakes: deben ser deterministas y servir de harness para la
// suite de contrato, no atajos que simulan un resultado aprobado.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LearningLoopError, normalizeAnswer } from '../src/index.ts';
import {
  createFakeEvaluator,
  createFakeLearningSession,
  createManualClock,
  createMemoryStateStore,
} from '../src/testing.ts';

const input = {
  cardId: 'c1',
  prompt: 'p',
  expected: 'París',
  accepted: ['Paris'],
  recalled: 'PARIS.',
};

function expectCode(body: () => unknown, code: string): void {
  try {
    body();
  } catch (error) {
    assert.ok(error instanceof LearningLoopError);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

describe('fakes de testing', () => {
  it('el reloj manual es callable, advance y set con validación estricta', () => {
    const clock = createManualClock('2026-01-01T00:00:00.000Z');
    assert.equal(clock(), '2026-01-01T00:00:00.000Z');
    assert.equal(clock.now(), clock());
    clock.advance(1_500);
    assert.equal(clock.now(), '2026-01-01T00:00:01.500Z');
    clock.set('2030-12-31T23:59:59.999Z');
    assert.equal(clock.now(), '2030-12-31T23:59:59.999Z');
    expectCode(() => createManualClock('ayer'), 'invalid_clock');
    expectCode(() => clock.advance(Number.POSITIVE_INFINITY), 'invalid_clock');
    expectCode(() => clock.set('2030-12-31'), 'invalid_clock');
  });

  it('el evaluador falso usa el evaluador exacto salvo los ids forzados', () => {
    const evaluator = createFakeEvaluator({
      correctFor: { c2: false },
      failFor: ['c3'],
    });
    assert.deepEqual(evaluator.evaluate(input), { correct: true });
    assert.deepEqual(evaluator.evaluate({ ...input, cardId: 'c2' }), { correct: false });
    expectCode(() => evaluator.evaluate({ ...input, cardId: 'c3' }), 'evaluation_failed');
    assert.equal(evaluator.calls.length, 3);
    assert.equal(evaluator.calls[0]?.recalled, 'PARIS.');
    assert.equal(normalizeAnswer(evaluator.calls[0]?.recalled ?? ''), 'paris');
  });

  it('la sesión fake comparte motor, reloj, store y criticidad baja', async () => {
    const fake = createFakeLearningSession({ startIso: '2027-01-01T00:00:00.000Z', id: 'fake-a' });
    assert.equal(fake.session.id, 'fake-a');
    assert.equal(fake.session.criticality, 'low');
    assert.equal(fake.clock.now(), '2027-01-01T00:00:00.000Z');
    await fake.session.addCard({
      id: 'tarjeta',
      prompt: 'p',
      answer: 'a',
      hints: ['pista'],
    });
    assert.equal(fake.store.get('tarjeta')?.card.answer, 'a');
    const result = await fake.session.submit({
      cardId: 'tarjeta',
      recalled: 'a',
      confidence: 1,
      usedHint: false,
    });
    assert.equal(result.at, '2027-01-01T00:00:00.000Z');
    assert.equal(result.hintLevel, 0);
  });

  it('re-exporta el store en memoria del adapter de referencia', () => {
    const store = createMemoryStateStore();
    assert.deepEqual(store.list(), []);
    assert.equal(store.get('ausente'), undefined);
  });
});
