// Adapter de archivo atómico: contrato completo + corruptura, limpieza de
// temporales, durabilidad entre instancias y escrituras concurrentes.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTemporalFactsError } from '../src/errors.ts';
import { createFactStore } from '../src/store.ts';
import { createAtomicFileStorage } from '../src/storage.ts';
import { createManualClock } from '../src/testing.ts';
import { assertValidState } from '../src/validate.ts';
import { runStoreContract, sampleInput, START } from './contract.ts';

async function fixture(): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'temporal-facts-'));
  return { dir, path: join(dir, 'facts.json') };
}

runStoreContract('archivo atómico', async () => {
  const { dir, path } = await fixture();
  const clock = createManualClock(START);
  const storage = createAtomicFileStorage({ path });
  const store = createFactStore({ storage, clock });
  return {
    store,
    storage,
    clock,
    teardown: async (): Promise<void> => { await rm(dir, { recursive: true, force: true }); },
  };
});

test('archivo atómico: crea el directorio y persiste el estado en JSON', async () => {
  const { dir } = await fixture();
  const path = join(dir, 'nested', 'facts.json');
  try {
    const clock = createManualClock(START);
    const store = createFactStore({ storage: createAtomicFileStorage({ path }), clock });
    const fact = await store.assertFact(sampleInput({ id: 'durable' }));

    const raw = await readFile(path, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    assertValidState(parsed);
    assert.equal((parsed as { facts: readonly { id: string }[] }).facts[0]?.id, fact.id);
    assert.ok(raw.endsWith('\n'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('archivo atómico: sobreescribe sin dejar .tmp ni .bak', async () => {
  const { dir, path } = await fixture();
  try {
    const clock = createManualClock(START);
    const store = createFactStore({ storage: createAtomicFileStorage({ path }), clock });
    await store.assertFact(sampleInput({ id: 'uno' }));
    await store.assertFact(sampleInput({ id: 'dos' }));
    clock.set('2026-11-02T00:00:00.000Z');
    await store.deprecate('uno', 'motivo');
    assert.equal((await store.state()).facts.length, 2);

    const entries = await readdir(dir);
    assert.deepEqual(entries.sort(), ['facts.json']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('archivo atómico: JSON corrupto y esquema desconocido dan error tipado', async () => {
  const { dir, path } = await fixture();
  try {
    const storage = createAtomicFileStorage({ path });
    assert.equal(await storage.load(), null);

    await writeFile(path, '{ json inválido', 'utf8');
    await assert.rejects(
      () => storage.load(),
      (error: unknown) => isTemporalFactsError(error, 'corrupt'),
    );

    await writeFile(path, JSON.stringify({ schema: 2, facts: [] }), 'utf8');
    await assert.rejects(
      () => storage.load(),
      (error: unknown) => isTemporalFactsError(error, 'corrupt'),
    );

    await writeFile(path, JSON.stringify({ schema: 1, facts: [{ id: 'x' }] }), 'utf8');
    await assert.rejects(
      () => storage.load(),
      (error: unknown) => isTemporalFactsError(error, 'corrupt'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('archivo atómico: dos stores sobre la misma ruta no pierden escrituras', async () => {
  const { dir, path } = await fixture();
  try {
    const clock = createManualClock(START);
    const storage = createAtomicFileStorage({ path });
    const first = createFactStore({ storage, clock });
    const second = createFactStore({ storage, clock });
    await Promise.all(
      Array.from({ length: 12 }, (_unused, index) => (
        index % 2 === 0
          ? first.assertFact(sampleInput({ id: `par-${index}` }))
          : second.assertFact(sampleInput({ id: `impar-${index}` }))
      )),
    );

    const reopened = createFactStore({ storage: createAtomicFileStorage({ path }), clock });
    const state = await reopened.state();
    assertValidState(state);
    assert.equal(state.facts.length, 12);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
