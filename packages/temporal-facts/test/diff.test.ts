// Comportamiento del diff: cambios sobre el mismo id, filtros, ejes de tiempo
// y aislamiento de las instantáneas devueltas.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDiff, changedFields, contentChanges } from '../src/diff.ts';
import { createFactStore } from '../src/store.ts';
import { createMemoryStorage } from '../src/storage.ts';
import { createManualClock } from '../src/testing.ts';
import { atDay, sampleInput, START } from './contract.ts';

function makeStore() {
  return createFactStore({ storage: createMemoryStorage(), clock: createManualClock(START) });
}

test('diff: changedFields detecta solo los campos modificados', async () => {
  const store = makeStore();
  const original = await store.assertFact(sampleInput({ id: 'x', tags: ['menu'] }));
  const modified = {
    ...original,
    statement: 'La cena es pescado',
    confidence: 0.5,
    tags: ['menu', 'viernes'],
  };
  assert.deepEqual(changedFields(original, modified), ['statement', 'confidence', 'tags']);
  assert.deepEqual(changedFields(original, original), []);
});

test('diff: contentChanges ignora metadatos de transición', async () => {
  const store = makeStore();
  const original = await store.assertFact(sampleInput({ id: 'x' }));
  const replaced = {
    ...original,
    statement: 'nueva redacción',
    recordedAt: atDay(2),
    status: 'reemplazado' as const,
    version: 2,
  };
  assert.deepEqual(changedFields(original, replaced).includes('version'), true);
  assert.deepEqual(contentChanges(original, replaced), ['statement']);
});

test('diff: buildDiff separa altas, bajas y cambios con el mismo id', async () => {
  const store = makeStore();
  const original = await store.assertFact(sampleInput({ id: 'x', statement: 'pollo' }));
  const added = await store.assertFact(sampleInput({ id: 'y', subject: 'clima' }));
  const removed = await store.assertFact(sampleInput({ id: 'z', subject: 'transporte' }));
  const modified = { ...original, statement: 'pescado' };

  const diff = buildDiff(
    [original, removed],
    [modified, added],
    START,
    atDay(3),
  );
  assert.deepEqual(diff.added.map((fact) => fact.id), ['y']);
  assert.deepEqual(diff.removed.map((fact) => fact.id), ['z']);
  assert.deepEqual(diff.changed.map((change) => change.id), ['x']);
  assert.deepEqual(diff.changed[0]?.fields, ['statement']);
  assert.equal(diff.from, START);
  assert.equal(diff.to, atDay(3));
  assert.equal(diff.atFrom, undefined);
  assert.equal(diff.atTo, undefined);
});

test('diff: el filtro por subject acota ambos lados de la comparación', async () => {
  const clock = createManualClock(START);
  const store = createFactStore({ storage: createMemoryStorage(), clock });
  await store.assertFact(sampleInput({ id: 'cena-1', subject: 'cena' }));
  clock.set(atDay(2));
  await store.assertFact(sampleInput({ id: 'clima-1', subject: 'clima', validFrom: atDay(2) }));

  const diff = await store.diff(START, atDay(3), { subject: 'cena' });
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.changed, []);

  const all = await store.diff(START, atDay(3));
  assert.deepEqual(all.added.map((fact) => fact.id), ['clima-1']);
});

test('diff: atFrom y atTo permiten comparar distintos instantes del mundo', async () => {
  const clock = createManualClock(START);
  const store = createFactStore({ storage: createMemoryStorage(), clock });
  await store.assertFact(sampleInput({ id: 'ventana', validFrom: atDay(2), validUntil: atDay(5) }));

  const before = await store.diff(START, atDay(3));
  assert.deepEqual(before.added.map((fact) => fact.id), ['ventana']);

  const withWorldTime = await store.diff(START, atDay(3), { atFrom: atDay(3), atTo: atDay(6) });
  assert.equal(withWorldTime.atFrom, atDay(3));
  assert.equal(withWorldTime.atTo, atDay(6));
  assert.deepEqual(withWorldTime.added, []);
  assert.deepEqual(withWorldTime.removed.map((fact) => fact.id), ['ventana']);
});

test('diff: las instantáneas devueltas no cambian si el presente se muta después', async () => {
  const clock = createManualClock(START);
  const store = createFactStore({ storage: createMemoryStorage(), clock });
  await store.assertFact(sampleInput({ id: 'x' }));
  const diff = await store.diff(atDay(-1), START);

  clock.set(atDay(2));
  await store.deprecate('x', 'ya no sirve');

  assert.equal(diff.added[0]?.status, 'vigente');
  assert.equal((await store.get('x')).status, 'deprecado');
  assert.deepEqual(await store.asOf({ asOf: atDay(3) }), []);
});
