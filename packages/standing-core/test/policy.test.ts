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
  const selectMany = (seed: number, rate: number, count: number): string[] => {
    const rng = mulberry32(seed);
    return Array.from({ length: count }, () => chooseCounterparty(candidates, rate, rng)!.agentId);
  };
  const first = selectMany(99, 0.25, 5000);
  const replay = selectMany(99, 0.25, 5000);
  assert.deepEqual(first, replay);
  const explorationFraction = first.filter((agentId) => agentId !== 'strong').length / first.length;
  assert.ok(Math.abs(explorationFraction - 0.25) <= 0.04, `exploration fraction was ${explorationFraction}`);
  assert.ok(first.includes('strong') && first.some((agentId) => agentId !== 'strong'));
  const noExploration = selectMany(123, 0, 2000);
  assert.equal(noExploration.filter((agentId) => agentId !== 'strong').length, 0);
});
test('consolidation appends decay events and marks weak links pruned without deleting history', () => {
  const store = new BondStore({ ...DEFAULT_PARAMS, lambda: 0.1 }); store.append(({ ...interaction('1'), kind: 'interaction', adopted: 0, outcome: 0 } as import('../src/types.ts').BondEvent));
  const changes = consolidate(store, { now: '2026-11-11T00:00:00.000Z', params: { eta0: 0.05, etaPlus: 0.15, etaMinus: 0.6, lambda: 0.1 }, pruneThreshold: 0.02 });
  assert.equal(changes[0]?.pruned, true); assert.equal(store.get('agent-A', 'agent-B')?.pruned, true); assert.equal(store.get('agent-A', 'agent-B')?.events.length, 2);
  const restored = new BondStore({ ...DEFAULT_PARAMS, lambda: 0.1 }, store.snapshot()); assert.equal(restored.get('agent-A', 'agent-B')?.pruned, true);
});
test('diff reports added, changed and pruned edges; journal cites cause, term and origin', () => {
  const store = new BondStore(DEFAULT_PARAMS); const event = interaction('1'); const before = store.list(); const after = store.append(event);
  const next = store.list(); const diff = diffNetworks(before, next); assert.deepEqual(diff.added, [after.key]);
  const weak = { ...after, W: Math.max(0, after.W - 0.1) }; assert.deepEqual(diffNetworks([after], [weak]).changed[0], { key: after.key, before: after.W, after: weak.W });
  const line = describeChange({ ...after, W: 0 }, after, event, applyRule(0, event, DEFAULT_PARAMS).terms, undefined, { before: 1, after: 1.9 });
  assert.match(line, /spending limit for agent-B/); assert.match(line, /rose/); assert.match(line, /adoptó el resultado/); assert.match(line, /reinforcement/); assert.match(line, /\[real\]/);
});
test('H-060 diff ignores a bond already pruned in both snapshots', () => {
  const store = new BondStore(DEFAULT_PARAMS);
  const bond = store.append(interaction('already-pruned'));
  store.markPruned(bond.key);
  const pruned = store.list();
  assert.deepEqual(diffNetworks(pruned, structuredClone(pruned)), { added: [], removed: [], changed: [] });
  assert.deepEqual(diffNetworks([{ ...bond, pruned: false }], pruned).removed, [bond.key]);
});


