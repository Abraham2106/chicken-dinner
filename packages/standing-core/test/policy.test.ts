import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARAMS, tierFor, tierChange, spendCap, decidePayment, mulberry32, chooseCounterparty, BondStore, consolidate, diffNetworks, describeChange, applyRule } from '../src/index.ts';
import { interaction } from './fixtures.ts';
test('T-06 tiers muestran nivel y cambio solo al cruzar umbral', () => {
  assert.equal(tierFor(0, DEFAULT_PARAMS.tiers).name, 'new'); assert.equal(tierFor(0.36, DEFAULT_PARAMS.tiers).name, 'known');
  assert.equal(tierChange(0.2, 0.3, DEFAULT_PARAMS.tiers), undefined); assert.deepEqual(tierChange(0.2, 0.4, DEFAULT_PARAMS.tiers)?.after.name, 'known');
});
test('T-07 cap monotónico con mínimo y techo; pago inicial y montos sobre techo piden humano', () => {
  assert.equal(spendCap(0, DEFAULT_PARAMS.cap), 1); let previous = 0;
  for (let i = 0; i <= 100; i += 1) { const current = spendCap(i / 100, DEFAULT_PARAMS.cap); assert.ok(current >= previous); assert.ok(current <= DEFAULT_PARAMS.cap.ceiling); previous = current; }
  assert.deepEqual(decidePayment({ amount: 0.5, W: 1, isFirstPurchase: true, cap: DEFAULT_PARAMS.cap }).decision, 'needs-human');
  assert.equal(decidePayment({ amount: 21, W: 1, isFirstPurchase: false, cap: DEFAULT_PARAMS.cap }).reason, 'above-ceiling');
  assert.equal(decidePayment({ amount: 1, W: 0, isFirstPurchase: false, cap: DEFAULT_PARAMS.cap }).decision, 'auto');
});
test('T-19 exploration is seeded, explores weak links, otherwise takes strongest', () => {
  const candidates = [{ agentId: 'strong', W: 0.9 }, { agentId: 'new', W: 0 }, { agentId: 'medium', W: 0.2 }];
  assert.equal(chooseCounterparty(candidates, 0, mulberry32(7))?.agentId, 'strong');
  assert.equal(chooseCounterparty(candidates, 1, mulberry32(7))?.agentId, 'new');
  const first = Array.from({ length: 40 }, () => chooseCounterparty(candidates, 0.25, mulberry32(99))?.agentId);
  assert.deepEqual(first, Array.from({ length: 40 }, () => chooseCounterparty(candidates, 0.25, mulberry32(99))?.agentId));
});
test('consolidation appends decay events and marks weak links pruned without deleting history', () => {
  const store = new BondStore({ ...DEFAULT_PARAMS, lambda: 0.1 }); store.append(({ ...interaction('1'), kind: 'interaction', adopted: 0, outcome: 0 } as import('../src/types.ts').BondEvent));
  const changes = consolidate(store, { now: '2026-11-11T00:00:00.000Z', params: { eta0: 0.05, etaPlus: 0.15, etaMinus: 0.6, lambda: 0.1 }, pruneThreshold: 0.02 });
  assert.equal(changes[0]?.pruned, true); assert.equal(store.get('agent-A', 'agent-B')?.pruned, true); assert.equal(store.get('agent-A', 'agent-B')?.events.length, 2);
  const restored = new BondStore({ ...DEFAULT_PARAMS, lambda: 0.1 }, store.snapshot()); assert.equal(restored.get('agent-A', 'agent-B')?.pruned, true);
});
test('diff reports added, changed and pruned edges; journal cites cause, term and origin', () => {
  const store = new BondStore(DEFAULT_PARAMS); const event = interaction('1'); const before = store.list(); const after = store.append(event);
  const next = store.list(); const diff = diffNetworks(before, next); assert.deepEqual(diff.added, ['agent-A->agent-B']);
  const weak = { ...after, W: Math.max(0, after.W - 0.1) }; assert.deepEqual(diffNetworks([after], [weak]).changed[0], { key: after.key, before: after.W, after: weak.W });
  const line = describeChange({ ...after, W: 0 }, after, event, applyRule(0, event, DEFAULT_PARAMS).terms, undefined, { before: 1, after: 1.9 });
  assert.match(line, /tope de agent-B/); assert.match(line, /subió/); assert.match(line, /adoptó el resultado/); assert.match(line, /refuerzo/); assert.match(line, /\[real\]/);
});


