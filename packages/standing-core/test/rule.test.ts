import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRule, DEFAULT_PARAMS, StandingError } from '../src/index.ts';
import { interaction } from './fixtures.ts';
const params = { eta0: 0.05, etaPlus: 0.15, etaMinus: 0.6, lambda: 0.01 };
test('T-04 adopción refuerza, no adopción olvida, fallo debilita y W queda acotado', () => {
  const adopted = applyRule(0.5, interaction('1'), params); assert.ok(adopted.next > 0.5); assert.equal(adopted.terms.reinforce, (0.05 + 0.15 * 0.9) * 0.5);
  const quiet = applyRule(0.5, interaction('2', { adopted: 0 }), params); assert.equal(quiet.next, 0.495); assert.equal(quiet.terms.reinforce, 0);
  const failed = applyRule(0.5, interaction('3', { failed: 1 }), params); assert.ok(failed.next < 0.5); assert.ok(failed.delta < 0);
  assert.equal(applyRule(1, interaction('4'), { ...params, lambda: 0 }).next, 1);
});
test('T-05 propiedad con semilla: 600 casos en rango y fallos nunca aumentan W', () => {
  let state = 0x12345678; const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  for (let i = 0; i < 600; i += 1) { const W = random(); const event = interaction(String(i), { adopted: random() < 0.5 ? 0 : 1, outcome: random(), failed: 1 }); const result = applyRule(W, event, params); assert.ok(result.next >= 0 && result.next <= 1); assert.ok(result.delta <= 0, `ΔW=${result.delta}`); }
});
test('T-05b propiedad con semilla: 600 interacciones sin fallo conservan rango y adopción alta no baja W', () => {
  let state = 0x9e3779b9; const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const noDecay = { ...params, lambda: 0 };
  for (let i = 0; i < 600; i += 1) {
    const W = random(); const event = interaction(`no-failure-${i}`, { adopted: random() < 0.5 ? 0 : 1, outcome: random(), failed: 0 });
    const result = applyRule(W, event, noDecay);
    assert.ok(result.next >= 0 && result.next <= 1, `W fuera de rango en caso ${i}: ${result.next}`);
    if (event.kind === 'interaction' && event.adopted === 1 && event.outcome > 0.8) assert.ok(result.next >= W, `adopción de alto resultado bajó W: ${W} → ${result.next}`);
  }
});
test('marca de continuidad es fallo y los números inválidos producen errores tipados', () => {
  const flag = { ...interaction('5'), kind: 'continuity-flag' as const }; assert.ok(applyRule(0.7, flag, DEFAULT_PARAMS).delta < 0);
  assert.throws(() => applyRule(0.5, interaction('6', { outcome: Number.NaN }), params), StandingError);
  assert.throws(() => applyRule(0.5, interaction('7', { outcome: 1.1 }), params), /outcome/);
});
test('corrección humana fija explícitamente W', () => { const correction = { ...interaction('8'), kind: 'human-correction' as const, value: 0.77 }; assert.equal(applyRule(0.2, correction, params).next, 0.77); });
