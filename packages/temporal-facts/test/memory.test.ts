// Adapter de memoria: contrato completo + propiedades de aislamiento y concurrencia.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFactStore } from '../src/store.ts';
import { createMemoryStorage } from '../src/storage.ts';
import { createManualClock } from '../src/testing.ts';
import { assertValidState } from '../src/validate.ts';
import { runStoreContract, sampleInput, START } from './contract.ts';

runStoreContract('memoria', async () => {
  const clock = createManualClock(START);
  const storage = createMemoryStorage();
  const store = createFactStore({ storage, clock });
  return {
    store,
    storage,
    clock,
    teardown: async (): Promise<void> => {},
  };
});

test('memoria: storage vacío devuelve null y guarda copias aisladas', async () => {
  const storage = createMemoryStorage();
  assert.equal(await storage.load(), null);

  const state = { schema: 1 as const, facts: [] };
  await storage.save(state);
  const loaded = await storage.load();
  assert.ok(loaded);
  const mutable = loaded as unknown as { facts: unknown[] };
  mutable.facts.push('intruso');
  assert.deepEqual((await storage.load())?.facts, []);
});

test('memoria: dos save concurrentes dejan un estado válido', async () => {
  const storage = createMemoryStorage();
  const clock = createManualClock(START);
  const first = { schema: 1 as const, facts: [await buildFact('a', clock)] };
  const second = { schema: 1 as const, facts: [await buildFact('b', clock)] };
  await Promise.all([storage.save(first), storage.save(second)]);
  const loaded = await storage.load();
  assert.ok(loaded);
  assertValidState(loaded);
  assert.equal(loaded.facts.length, 1);
  assert.ok(['a', 'b'].includes(loaded.facts[0]?.id ?? ''));
});

test('memoria: 30 escrituras concurrentes conservan todos los hechos', async () => {
  const clock = createManualClock(START);
  const storage = createMemoryStorage();
  const store = createFactStore({ storage, clock });
  await Promise.all(
    Array.from({ length: 30 }, (_unused, index) => store.assertFact(sampleInput({ id: `f-${index}` }))),
  );
  const state = await store.state();
  assert.equal(state.facts.length, 30);
  assertValidState(state);
  assert.equal(new Set(state.facts.map((fact) => fact.id)).size, 30);
});

test('memoria: stores distintos no comparten estado', async () => {
  const clock = createManualClock(START);
  const first = createFactStore({ storage: createMemoryStorage(), clock });
  const second = createFactStore({ storage: createMemoryStorage(), clock });
  await first.assertFact(sampleInput({ id: 'solo-primero' }));
  assert.deepEqual(await second.list(), []);
});

async function buildFact(id: string, clock: ReturnType<typeof createManualClock>) {
  const store = createFactStore({ storage: createMemoryStorage(), clock });
  return store.assertFact(sampleInput({ id }));
}
