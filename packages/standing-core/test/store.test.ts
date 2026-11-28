import test from 'node:test';
import assert from 'node:assert/strict';
import { BondStore, DEFAULT_PARAMS, replay, bondKey, StandingError } from '../src/index.ts';
import { interaction } from './fixtures.ts';
test('T-24 replay coincide con store y snapshot JSON restaura estado', () => {
  const events = [interaction('1'), interaction('2'), interaction('3', { adopted: 0 })]; const store = new BondStore(DEFAULT_PARAMS);
  for (const event of events) store.append(event);
  assert.equal(replay(events, DEFAULT_PARAMS).get(bondKey(events[0]!.from, events[0]!.to))?.W, store.get('agent-A', 'agent-B')?.W);
  const restored = new BondStore(DEFAULT_PARAMS, JSON.parse(JSON.stringify(store.snapshot())));
  assert.deepEqual(restored.get('agent-A', 'agent-B'), store.get('agent-A', 'agent-B'));
});
test('T-30 rechaza evento sin dueño; nuevo lazo empieza en cero', () => {
  const store = new BondStore(DEFAULT_PARAMS); const bad = { ...interaction('1'), toOwner: '' };
  assert.throws(() => store.append(bad), (error: unknown) => error instanceof StandingError && error.code === 'standing.owner_required');
  const quiet = { ...interaction('2'), adopted: 0 as const, outcome: 0 }; assert.equal(store.append(quiet).W, 0);
});
test('T-31 append recalcula únicamente el lazo afectado', () => {
  const store = new BondStore(DEFAULT_PARAMS); store.append(interaction('1'));
  const other = { ...interaction('2'), from: { agentId: 'agent-C', ownerId: 'carl' }, fromOwner: 'carl' }; store.append(other);
  assert.equal(store.recalculationCount, 2); store.append(interaction('3')); assert.equal(store.recalculationCount, 3); assert.equal(store.list().length, 2);
});
