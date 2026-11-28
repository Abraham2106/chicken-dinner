// Contrato reutilizable para cualquier FactStore montado sobre un FactStorage.
// Se ejecuta igual para el adapter de memoria y para el de archivo atómico.
// Ningún caso usa t.skip: todos los adapters deben cumplirlo por completo.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { isTemporalFactsError, type TemporalFactsErrorCode } from '../src/errors.ts';
import { createFactStore } from '../src/store.ts';
import { shiftIso } from '../src/time.ts';
import type { FactStorage, FactStore, AssertFactInput } from '../src/types.ts';
import { assertValidState } from '../src/validate.ts';
import type { ManualClock } from '../src/testing.ts';

export interface StoreFixture {
  readonly store: FactStore;
  readonly storage: FactStorage;
  readonly clock: ManualClock;
  teardown(): Promise<void>;
}

export type StoreFactory = () => Promise<StoreFixture>;

export const START = '2026-11-01T00:00:00.000Z';

export function atDay(day: number): string {
  return shiftIso(START, day);
}

export function sampleInput(overrides: Partial<AssertFactInput> = {}): AssertFactInput {
  return {
    subject: 'cena',
    statement: 'La cena del viernes es pollo',
    sources: [{ id: 'src-1', label: 'bitácora', sha1: 'a'.repeat(40) }],
    confidence: 0.8,
    validFrom: START,
    ...overrides,
  };
}

function withFixture(
  make: StoreFactory,
  run: (fixture: StoreFixture) => Promise<void>,
): (t: TestContext) => Promise<void> {
  return async (t: TestContext): Promise<void> => {
    const fixture = await make();
    try {
      await run(fixture);
    } finally {
      await fixture.teardown();
    }
  };
}

function rejectsCode(code: TemporalFactsErrorCode | undefined): (error: unknown) => boolean {
  return (error: unknown) => isTemporalFactsError(error, code);
}

export function runStoreContract(label: string, make: StoreFactory): void {
  test(`${label}: estado inicial vacío y get inexistente es error tipado`, withFixture(make, async ({ store }) => {
    assert.deepEqual(await store.state(), { schema: 1, facts: [] });
    assert.deepEqual(await store.list(), []);
    await assert.rejects(() => store.get('no-existe'), rejectsCode('not_found'));
  }));

  test(`${label}: assertFact usa el reloj inyectado y conserva la fuente`, withFixture(make, async ({ store, clock }) => {
    clock.set(atDay(2));
    const fact = await store.assertFact(sampleInput({ id: 'f-1' }));
    assert.equal(fact.id, 'f-1');
    assert.equal(fact.recordedAt, atDay(2));
    assert.equal(fact.validFrom, START);
    assert.equal(fact.status, 'vigente');
    assert.equal(fact.version, 1);
    assert.equal(fact.confidence, 0.8);
    assert.deepEqual(fact.sources, [{ id: 'src-1', label: 'bitácora', sha1: 'a'.repeat(40) }]);
    assert.deepEqual(fact.supersedes, []);
    assert.deepEqual(fact.tags, []);
  }));

  test(`${label}: assertFact rechaza texto vacío`, withFixture(make, async ({ store }) => {
    await assert.rejects(() => store.assertFact(sampleInput({ subject: ' ' })), rejectsCode('invalid_fact'));
    await assert.rejects(() => store.assertFact(sampleInput({ statement: '' })), rejectsCode('invalid_fact'));
  }));

  test(`${label}: assertFact exige fuente citada con id y label`, withFixture(make, async ({ store }) => {
    await assert.rejects(() => store.assertFact(sampleInput({ sources: [] })), rejectsCode('invalid_fact'));
    await assert.rejects(
      () => store.assertFact(sampleInput({ sources: [{ id: 'x', label: '' }] })),
      rejectsCode('invalid_fact'),
    );
    await assert.rejects(
      () => store.assertFact(sampleInput({ sources: [{ id: 'x' } as unknown as { id: string; label: string }] })),
      rejectsCode('invalid_fact'),
    );
  }));

  test(`${label}: assertFact valida la confianza`, withFixture(make, async ({ store }) => {
    await assert.rejects(() => store.assertFact(sampleInput({ confidence: -0.1 })), rejectsCode('invalid_fact'));
    await assert.rejects(() => store.assertFact(sampleInput({ confidence: 1.1 })), rejectsCode('invalid_fact'));
    await assert.rejects(() => store.assertFact(sampleInput({ confidence: Number.NaN })), rejectsCode('invalid_fact'));
  }));

  test(`${label}: assertFact valida las fechas del hecho`, withFixture(make, async ({ store }) => {
    await assert.rejects(() => store.assertFact(sampleInput({ validFrom: 'ayer' })), rejectsCode('invalid_fact'));
    await assert.rejects(
      () => store.assertFact(sampleInput({ validFrom: START, validUntil: START })),
      rejectsCode('invalid_fact'),
    );
    await assert.rejects(
      () => store.assertFact(sampleInput({ validFrom: '2026-13-01T00:00:00.000Z' })),
      rejectsCode('invalid_fact'),
    );
  }));

  test(`${label}: assertFact rechaza id duplicado con conflict`, withFixture(make, async ({ store }) => {
    await store.assertFact(sampleInput({ id: 'dup' }));
    await assert.rejects(() => store.assertFact(sampleInput({ id: 'dup' })), rejectsCode('conflict'));
  }));

  test(`${label}: get devuelve copias aisladas`, withFixture(make, async ({ store }) => {
    await store.assertFact(sampleInput({ id: 'a' }));
    const first = await store.get('a');
    const mutable = first as unknown as { statement: string; sources: { label: string }[] };
    mutable.statement = 'modificado sin guardar';
    mutable.sources[0]!.label = 'modificada sin guardar';
    assert.equal((await store.get('a')).statement, sampleInput().statement);
    assert.equal((await store.get('a')).sources[0]?.label, 'bitácora');
  }));

  test(`${label}: list filtra por subject, status y activeOnly`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'a', subject: 'cena' }));
    await store.assertFact(sampleInput({ id: 'b', subject: 'clima' }));
    clock.set(atDay(1));
    await store.deprecate('a', 'ya no aplica');

    assert.equal((await store.list()).length, 2);
    assert.deepEqual((await store.list({ subject: 'clima' })).map((fact) => fact.id), ['b']);
    assert.deepEqual((await store.list({ status: 'deprecado' })).map((fact) => fact.id), ['a']);
    assert.deepEqual((await store.list({ activeOnly: true })).map((fact) => fact.id), ['b']);
    await assert.rejects(
      () => store.list({ status: 'inventado' as 'vigente' }),
      rejectsCode('invalid_query'),
    );
  }));

  test(`${label}: asOf ignora lo que aún no se conocía en el corte`, withFixture(make, async ({ store, clock }) => {
    clock.set(atDay(0));
    await store.assertFact(sampleInput({ id: 'temprano' }));
    clock.set(atDay(10));
    await store.assertFact(sampleInput({ id: 'tarde', validFrom: atDay(10) }));

    assert.deepEqual((await store.asOf({ asOf: atDay(5) })).map((fact) => fact.id), ['temprano']);
    assert.deepEqual((await store.asOf({ asOf: atDay(11) })).map((fact) => fact.id), ['temprano', 'tarde']);
  }));

  test(`${label}: asOf respeta el intervalo de validez del mundo`, withFixture(make, async ({ store }) => {
    await store.assertFact(sampleInput({
      id: 'ventana',
      validFrom: atDay(5),
      validUntil: atDay(8),
    }));

    assert.deepEqual(await store.asOf({ asOf: atDay(6), at: atDay(4) }), []);
    assert.equal((await store.asOf({ asOf: atDay(6), at: atDay(5) })).length, 1);
    assert.equal((await store.asOf({ asOf: atDay(6), at: atDay(7) })).length, 1);
    assert.deepEqual(await store.asOf({ asOf: atDay(6), at: atDay(8) }), []);
  }));

  test(`${label}: asOf no muta el presente`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'a' }));
    clock.set(atDay(2));
    await store.assertFact(sampleInput({ id: 'b', validFrom: atDay(2) }));
    const before = await store.state();
    await store.asOf({ asOf: atDay(0) });
    await store.believedAMonthAgo(atDay(40));
    assert.deepEqual(await store.state(), before);
  }));

  test(`${label}: asOf filtra subject y valida sus fechas`, withFixture(make, async ({ store }) => {
    await store.assertFact(sampleInput({ id: 'a', subject: 'cena' }));
    await store.assertFact(sampleInput({ id: 'b', subject: 'clima' }));
    assert.deepEqual((await store.asOf({ asOf: atDay(1), subject: 'clima' })).map((fact) => fact.id), ['b']);
    await assert.rejects(() => store.asOf({ asOf: 'mal' }), rejectsCode('invalid_query'));
    await assert.rejects(() => store.asOf({ asOf: atDay(1), at: 'mal' }), rejectsCode('invalid_query'));
    await assert.rejects(() => store.asOf({ asOf: atDay(1), subject: '' }), rejectsCode('invalid_query'));
  }));

  test(`${label}: deprecate conserva el hecho y registra motivo`, withFixture(make, async ({ store, clock }) => {
    const original = await store.assertFact(sampleInput({ id: 'a' }));
    clock.set(atDay(3));
    const deprecated = await store.deprecate('a', 'la fuente cambió');
    assert.equal(deprecated.status, 'deprecado');
    assert.equal(deprecated.endedAt, atDay(3));
    assert.equal(deprecated.deprecationReason, 'la fuente cambió');
    assert.equal(deprecated.version, 2);
    assert.equal((await store.state()).facts.length, 1);
    // La versión histórica es exactamente lo que se creía antes de deprecar:
    // sigue vigente, con su endedAt en el instante de la transición.
    const past = await store.asOf({ asOf: atDay(2) });
    assert.equal(past.length, 1);
    assert.equal(past[0]?.status, 'vigente');
    assert.equal(past[0]?.version, original.version);
    assert.equal(past[0]?.statement, original.statement);
    assert.equal(past[0]?.endedAt, atDay(3));
    // El hecho deprecado ya no se cree a partir del instante en que se deprecó.
    assert.deepEqual(await store.asOf({ asOf: atDay(3) }), []);
    assert.equal((await store.list({ status: 'deprecado' })).length, 1);
  }));

  test(`${label}: deprecate inexistente y repetido son errores tipados`, withFixture(make, async ({ store, clock }) => {
    await assert.rejects(() => store.deprecate('nope', 'motivo'), rejectsCode('not_found'));
    await store.assertFact(sampleInput({ id: 'a' }));
    await store.deprecate('a', 'primero');
    clock.set(atDay(1));
    await assert.rejects(() => store.deprecate('a', 'segundo'), rejectsCode('conflict'));
    await assert.rejects(() => store.deprecate('a', ''), rejectsCode('invalid_fact'));
  }));

  test(`${label}: supersede cierra el anterior sin borrarlo`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'viejo', statement: 'pollo' }));
    clock.set(atDay(4));
    const nuevo = await store.supersede('viejo', sampleInput({
      id: 'nuevo',
      statement: 'pescado',
      validFrom: atDay(4),
    }));
    const viejo = await store.get('viejo');
    assert.deepEqual(nuevo.supersedes, ['viejo']);
    assert.equal(viejo.status, 'reemplazado');
    assert.equal(viejo.endedAt, atDay(4));
    assert.equal(viejo.supersededBy, 'nuevo');
    assert.equal((await store.state()).facts.length, 2);
    assert.equal((await store.asOf({ asOf: atDay(3) }))[0]?.statement, 'pollo');
    assert.equal((await store.asOf({ asOf: atDay(5) }))[0]?.statement, 'pescado');
  }));

  test(`${label}: supersede valida subject, existencia y estado`, withFixture(make, async ({ store, clock }) => {
    await assert.rejects(
      () => store.supersede('nope', sampleInput({ id: 'x' })),
      rejectsCode('not_found'),
    );
    await store.assertFact(sampleInput({ id: 'a', subject: 'cena' }));
    await assert.rejects(
      () => store.supersede('a', sampleInput({ id: 'x', subject: 'clima' })),
      rejectsCode('conflict'),
    );
    clock.set(atDay(1));
    await store.supersede('a', sampleInput({ id: 'b' }));
    await assert.rejects(
      () => store.supersede('a', sampleInput({ id: 'c' })),
      rejectsCode('conflict'),
    );
  }));

  test(`${label}: el historial reconstruye varias generaciones de reemplazos`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'a', statement: 'pollo' }));
    clock.set(atDay(2));
    await store.supersede('a', sampleInput({ id: 'b', statement: 'pescado', validFrom: atDay(2) }));
    clock.set(atDay(4));
    await store.supersede('b', sampleInput({ id: 'c', statement: 'vegetariano', validFrom: atDay(4) }));

    assert.equal((await store.asOf({ asOf: atDay(1) }))[0]?.statement, 'pollo');
    assert.equal((await store.asOf({ asOf: atDay(3) }))[0]?.statement, 'pescado');
    assert.equal((await store.asOf({ asOf: atDay(5) }))[0]?.statement, 'vegetariano');
    assert.equal((await store.state()).history?.length, 2);
  }));

  test(`${label}: diff entre dos instantes separa altas y bajas`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'viejo', statement: 'pollo' }));
    clock.set(atDay(3));
    await store.assertFact(sampleInput({ id: 'extra', subject: 'clima', validFrom: atDay(3) }));

    const first = await store.diff(atDay(1), atDay(4));
    assert.deepEqual(first.added.map((fact) => fact.id), ['extra']);
    assert.deepEqual(first.removed, []);
    assert.deepEqual(first.changed, []);

    clock.set(atDay(5));
    await store.supersede('viejo', sampleInput({ id: 'nuevo', statement: 'pescado', validFrom: atDay(5) }));
    const second = await store.diff(atDay(4), atDay(6));
    assert.deepEqual(second.added.map((fact) => fact.id), ['nuevo']);
    assert.deepEqual(second.removed.map((fact) => fact.id), ['viejo']);
    assert.equal(second.changed.length, 1);
    assert.equal(second.changed[0]?.id, 'nuevo');
    assert.equal(second.changed[0]?.before.id, 'viejo');
    assert.ok(second.changed[0]?.fields.includes('statement'));
  }));

  test(`${label}: diff valida el rango y las opciones`, withFixture(make, async ({ store }) => {
    await assert.rejects(() => store.diff(atDay(3), atDay(1)), rejectsCode('invalid_query'));
    await assert.rejects(() => store.diff('mal', atDay(1)), rejectsCode('invalid_query'));
    await assert.rejects(() => store.diff(atDay(1), atDay(2), { atTo: 'mal' }), rejectsCode('invalid_query'));
    await assert.rejects(() => store.diff(atDay(1), atDay(2), { subject: '' }), rejectsCode('invalid_query'));
  }));

  test(`${label}: weeklyDiff usa la ventana de siete días del reloj`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'viejo' }));
    clock.set(atDay(10));
    await store.assertFact(sampleInput({ id: 'reciente', validFrom: atDay(10) }));

    const diff = await store.weeklyDiff();
    assert.equal(diff.from, atDay(3));
    assert.equal(diff.to, atDay(10));
    assert.deepEqual(diff.added.map((fact) => fact.id), ['reciente']);
    assert.deepEqual(diff.removed, []);
  }));

  test(`${label}: believedAMonthAgo reconstruye hace treinta días`, withFixture(make, async ({ store, clock }) => {
    await store.assertFact(sampleInput({ id: 'viejo' }));
    clock.set(atDay(31));
    await store.assertFact(sampleInput({ id: 'reciente', validFrom: atDay(31) }));

    const belief = await store.believedAMonthAgo();
    assert.deepEqual(belief.map((fact) => fact.id), ['viejo']);
  }));

  test(`${label}: un segundo store sobre el mismo storage ve el estado persistido`, withFixture(make, async ({ store, storage, clock }) => {
    await store.assertFact(sampleInput({ id: 'persistido' }));
    const loaded = await storage.load();
    assert.ok(loaded);
    assertValidState(loaded);

    const reopened = createFactStore({ storage, clock });
    assert.equal((await reopened.get('persistido')).id, 'persistido');
  }));
}
