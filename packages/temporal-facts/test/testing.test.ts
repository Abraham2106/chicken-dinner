// Utilidades de testing y reloj inyectable: determinismo, errores y fake real.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTemporalFactsError } from '../src/errors.ts';
import { asClock, compareIso, DAY_MS, monthBefore, shiftIso, weekBefore } from '../src/time.ts';
import { createFakeFactStore, createManualClock } from '../src/testing.ts';
import { sampleInput, START } from './contract.ts';

test('testing: el reloj manual es invocable, avanza y se fija', () => {
  const clock = createManualClock(START);
  assert.equal(clock(), START);
  assert.equal(clock.now(), START);
  clock.advance(DAY_MS);
  assert.equal(clock.now(), '2026-11-02T00:00:00.000Z');
  clock.set('2026-12-25T12:30:00.000Z');
  assert.equal(clock(), '2026-12-25T12:30:00.000Z');
});

test('testing: el reloj manual rechaza fechas malas y avances no finitos', () => {
  assert.throws(() => createManualClock('ayer'), RangeError);
  const clock = createManualClock(START);
  assert.throws(() => clock.advance(Number.NaN), RangeError);
  assert.throws(() => clock.set('2026-13-01T00:00:00.000Z'), RangeError);
  assert.equal(clock.now(), START);
});

test('testing: asClock admite función, objeto y reloj real; rechaza otros valores', () => {
  const fixed = createManualClock(START);
  assert.equal(asClock(fixed).now(), START);
  assert.equal(asClock(() => START).now(), START);
  assert.equal(asClock().now().endsWith('Z'), true);
  assert.throws(
    () => asClock('2026-11-01T00:00:00.000Z' as unknown as () => string),
    (error: unknown) => isTemporalFactsError(error, 'invalid_option'),
  );
});

test('tiempo: shiftIso, weekBefore y monthBefore son UTC y exactos', () => {
  assert.equal(shiftIso(START, 1), '2026-11-02T00:00:00.000Z');
  assert.equal(shiftIso(START, -1), '2026-10-31T00:00:00.000Z');
  assert.equal(weekBefore(START), '2026-10-25T00:00:00.000Z');
  assert.equal(monthBefore(START), '2026-10-02T00:00:00.000Z');
  assert.equal(compareIso(START, weekBefore(START)), 1);
  assert.equal(compareIso(START, START), 0);
  assert.equal(compareIso('2026-10-25T00:00:00.000Z', START), -1);
  assert.throws(
    () => shiftIso('mal', 1),
    (error: unknown) => isTemporalFactsError(error, 'invalid_query'),
  );
});

test('testing: el fake usa el reloj y el generador de ids inyectados', async () => {
  let counter = 0;
  const fake = createFakeFactStore({
    startIso: START,
    idGenerator: () => `id-${++counter}`,
  });
  const fact = await fake.store.assertFact(sampleInput({ subject: 'cena' }));
  assert.equal(fact.id, 'id-1');
  assert.equal(fact.recordedAt, START);

  fake.clock.advance(7 * DAY_MS);
  const next = await fake.store.assertFact(sampleInput({ subject: 'clima' }));
  assert.equal(next.id, 'id-2');
  assert.equal(next.recordedAt, '2026-11-08T00:00:00.000Z');
  assert.deepEqual((await fake.store.asOf({ asOf: START })).map((item) => item.id), ['id-1']);
});

test('testing: el fake puede arrancar con estado precargado', async () => {
  const seed = createFakeFactStore({ startIso: START });
  await seed.store.assertFact(sampleInput({ id: 'semilla' }));
  const preloaded = createFakeFactStore({ startIso: START, initial: await seed.storage.load() ?? undefined });
  assert.equal((await preloaded.store.get('semilla')).subject, 'cena');
});
