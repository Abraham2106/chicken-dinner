// Pruebas del motor puro: mismo estado de entrada, mismo estado de salida,
// sin reloj, red ni almacenamiento indirectos.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CRITICALITIES,
  CRITICALITY_POLICIES,
  LearningLoopError,
  applyAttempt,
  asClock,
  buildPrompt,
  buildReveal,
  canReveal,
  cardProgress,
  cardView,
  computeGap,
  createCard,
  createExactEvaluator,
  createInitialState,
  describeAttempt,
  nextDue,
  normalizeAnswer,
  resolvePolicy,
} from '../src/index.ts';
import type { AttemptInput, CardState } from '../src/index.ts';

const NOW = '2026-11-27T00:00:00.000Z';
const low = resolvePolicy('low');
const card = createCard({
  id: 'motor',
  prompt: '¿Cuál es la capital de Francia?',
  answer: 'París',
  accepted: ['Paris'],
  hints: ['pista-general', 'pista-especifica'],
});

function attempt(input: Partial<AttemptInput> = {}): AttemptInput {
  return {
    cardId: 'motor',
    recalled: 'Paris',
    confidence: 0.9,
    usedHint: false,
    ...input,
  };
}

function step(state: CardState, overrides: Partial<AttemptInput> = {}, correct = true, now = NOW): CardState {
  return applyAttempt(state, attempt(overrides), correct, now);
}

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

describe('motor determinista', () => {
  it('normaliza respuesta sin depender de mayúsculas, acentos ni puntuación', () => {
    assert.equal(normalizeAnswer('  PÁRÍS. '), 'paris');
    assert.equal(normalizeAnswer('  París  '), 'paris');
    const evaluator = createExactEvaluator();
    const input = { cardId: 'motor', prompt: card.prompt, expected: card.answer, accepted: card.accepted };
    assert.deepEqual(evaluator.evaluate({ ...input, recalled: '  pÁrIs! ' }), { correct: true });
    assert.deepEqual(evaluator.evaluate({ ...input, recalled: 'Lyon' }), { correct: false });
    assert.deepEqual(evaluator.evaluate({ ...input, recalled: '   ' }), { correct: false });
  });

  it('las políticas de criticidad son crecientes en rigor y los overrides se validan', () => {
    assert.deepEqual([...CRITICALITIES], ['low', 'medium', 'high', 'critical']);
    for (let index = 1; index < CRITICALITIES.length; index += 1) {
      const previous = CRITICALITY_POLICIES[CRITICALITIES[index - 1] ?? 'low'];
      const current = CRITICALITY_POLICIES[CRITICALITIES[index] ?? 'low'];
      assert.ok(current.gapTolerance < previous.gapTolerance);
      assert.ok(current.minRetrievalsBeforeReveal >= previous.minRetrievalsBeforeReveal);
      assert.ok(current.masteryRate >= previous.masteryRate);
    }
    const custom = resolvePolicy('high', { gapTolerance: 0.2, minRetrievalsBeforeReveal: 4 });
    assert.equal(custom.gapTolerance, 0.2);
    assert.equal(custom.minRetrievalsBeforeReveal, 4);
    assert.equal(custom.criticality, 'high');
    assert.ok(Object.isFrozen(custom));
    expectCode(() => resolvePolicy('high', { gapTolerance: 2 }), 'invalid_option');
    expectCode(() => resolvePolicy('high', { fadeAfterStreak: 1.5 }), 'invalid_option');
    expectCode(() => resolvePolicy('high', { criticality: 'low' }), 'invalid_option');
    expectCode(() => resolvePolicy('alta' as 'low'), 'invalid_option');
  });

  it('la tarjeta es inmutable y cardView no expone la respuesta', () => {
    expectCode(() => createCard({ id: 'x', prompt: 'p', answer: ' ' }), 'invalid_card');
    expectCode(() => createCard({ id: 'x', prompt: 'p', answer: 'a', hints: [''] }), 'invalid_card');
    assert.ok(Object.isFrozen(card));
    assert.ok(Object.isFrozen(card.hints));
    const view = cardView(card);
    assert.equal(view.hintCount, 2);
    assert.ok(!JSON.stringify(view).includes('París'));
  });

  it('el estado inicial tiene andamiaje completo, brecha no medida y sin revelado', () => {
    const state = createInitialState(card, low, NOW);
    const gap = computeGap(state);
    assert.equal(state.hintLevel, 2);
    assert.equal(state.attempts.length, 0);
    assert.equal(gap.calibration, 'unmeasured');
    assert.equal(gap.withinTolerance, false);
    assert.equal(gap.attempts, 0);
    assert.equal(canReveal(state), false);
    expectCode(() => buildReveal(state, NOW), 'recall_required');
  });

  it('retira una pista tras la racha, la restaura con un fallo y no muta el estado previo', () => {
    const first = createInitialState(card, low, NOW);
    const second = step(first);
    assert.equal(first.hintLevel, 2);
    assert.equal(second.hintLevel, 1);
    assert.equal(second.fades, 1);
    assert.equal(second.streak, 0);
    const third = step(second);
    assert.equal(third.hintLevel, 0);
    const fourth = step(third, { recalled: 'Lyon', confidence: 0.4 }, false);
    assert.equal(fourth.hintLevel, 1);
    assert.equal(fourth.restores, 1);
    assert.equal(fourth.streak, 0);
    const supported = step(fourth, { usedHint: true }, true);
    assert.equal(supported.hintLevel, 1);
    assert.equal(supported.streak, 0);
    assert.equal(supported.fades, 2);
  });

  it('el informe separa creencia y recuerdo con signo y etiquetas explícitas', () => {
    let state = createInitialState(card, low, NOW);
    state = step(state, { recalled: 'Lyon', confidence: 1 }, false);
    state = step(state, { recalled: 'Paris', confidence: 0.2 }, true, '2026-11-27T00:01:00.000Z');
    const gap = computeGap(state);
    assert.equal(gap.attempts, 2);
    assert.equal(gap.recallRate, 0.5);
    assert.equal(gap.beliefMean, 0.6);
    assert.equal(gap.signedGap, 0.1);
    assert.equal(gap.absoluteGap, 0.1);
    assert.equal(gap.calibration, 'calibrated');
    assert.equal(gap.believedKnown, 1);
    assert.equal(gap.believedKnownButFailed, 1);
    assert.equal(gap.recalledButDoubted, 1);
    assert.deepEqual(gap.samples.map((sample) => sample.signedGap), [1, -0.8]);
  });

  it('clasifica sobreconfianza y subconfianza con la tolerancia de la criticidad', () => {
    const tight = resolvePolicy('critical');
    let over = createInitialState(card, tight, NOW);
    over = applyAttempt(over, attempt({ confidence: 1, recalled: 'Lyon' }), false, NOW);
    assert.equal(computeGap(over).calibration, 'overconfident');
    let under = createInitialState(card, tight, NOW);
    under = applyAttempt(under, attempt({ confidence: 0.1, recalled: 'Paris' }), true, NOW);
    assert.equal(computeGap(under).calibration, 'underconfident');
  });

  it('la maestría exige sin pistas, racha, tasa y calibración cuando la criticidad lo pide', () => {
    const strict = resolvePolicy('critical', { fadeAfterStreak: 1, masteryAttempts: 3, masteryStreak: 1 });
    let state = createInitialState(card, strict, NOW);
    state = step(state, { confidence: 1 }, true, '2026-11-27T00:01:00.000Z');
    state = step(state, { confidence: 1 }, true, '2026-11-27T00:02:00.000Z');
    state = step(state, { confidence: 1 }, true, '2026-11-27T00:03:00.000Z');
    assert.equal(state.hintLevel, 0);
    assert.equal(state.mastered, true);
    let doubtful = createInitialState(card, strict, NOW);
    doubtful = step(doubtful, { confidence: 0 }, true, '2026-11-27T00:01:00.000Z');
    doubtful = step(doubtful, { confidence: 0 }, true, '2026-11-27T00:02:00.000Z');
    doubtful = step(doubtful, { confidence: 0 }, true, '2026-11-27T00:03:00.000Z');
    assert.equal(doubtful.mastered, false);
  });

  it('nextDue crece sólo con aciertos y valida el instante', () => {
    assert.equal(nextDue(NOW, true, 0, low), '2026-11-28T00:00:00.000Z');
    assert.equal(nextDue(NOW, true, 3, low), '2026-12-05T00:00:00.000Z');
    assert.equal(nextDue(NOW, false, 5, low), '2026-11-27T00:10:00.000Z');
    expectCode(() => nextDue('ayer', true, 0, low), 'invalid_clock');
  });

  it('las vistas públicas nunca incluyen la respuesta', () => {
    let state = createInitialState(card, low, NOW);
    state = step(state);
    const prompt = buildPrompt(state);
    const progress = cardProgress(state);
    const result = describeAttempt(state);
    const reveal = buildReveal(state, NOW);
    for (const view of [prompt, progress, result]) {
      assert.ok(!JSON.stringify(view).includes('París'));
      assert.ok(!JSON.stringify(view).includes('Paris'));
    }
    assert.equal(reveal.answer, 'París');
    assert.equal(prompt.canReveal, true);
    assert.equal(result.seq, 1);
  });

  it('la criticidad alta exige dos evocaciones antes de revelar', () => {
    const strict = resolvePolicy('high');
    let state = createInitialState(card, strict, NOW);
    state = step(state);
    assert.equal(canReveal(state), false);
    expectCode(() => buildReveal(state, NOW), 'recall_required');
    state = step(state, {}, true, '2026-11-27T00:01:00.000Z');
    assert.equal(canReveal(state), true);
    assert.equal(buildReveal(state, NOW).attemptsUsed, 2);
  });

  it('asClock acepta objeto o función y rechaza formas inválidas', () => {
    assert.equal(asClock().now().length, 24);
    assert.equal(asClock(() => NOW).now(), NOW);
    assert.equal(asClock({ now: () => NOW }).now(), NOW);
    expectCode(() => asClock('2026-11-27T00:00:00.000Z' as unknown as () => string), 'invalid_clock');
  });

  it('applyAttempt rechaza entradas mal formadas sin registrarlas', () => {
    const state = createInitialState(card, low, NOW);
    expectCode(() => applyAttempt(state, attempt({ cardId: 'otra' }), true, NOW), 'invalid_attempt');
    expectCode(() => applyAttempt(state, attempt({ confidence: -0.1 }), true, NOW), 'invalid_attempt');
    expectCode(() => applyAttempt(state, attempt({ recalled: '' }), true, NOW), 'invalid_attempt');
    expectCode(() => applyAttempt(state, attempt(), 'si' as unknown as boolean, NOW), 'invalid_evaluator_result');
    expectCode(() => applyAttempt(state, attempt(), true, 'no-fecha'), 'invalid_clock');
  });
});
