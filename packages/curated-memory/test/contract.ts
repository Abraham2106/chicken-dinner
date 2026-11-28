// Contrato reutilizable para cualquier implementación del puerto MemoryStorage.
// Cada caso obtiene una fixture nueva y la limpia al terminar.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { isCuratedMemoryError } from '../src/errors.ts';
import { assertValidState } from '../src/schema.ts';
import type { MemoryStorage, StoredState } from '../src/types.ts';

export interface StorageFixture {
  storage: MemoryStorage;
  teardown(): Promise<void>;
}

export interface CorruptibleFixture extends StorageFixture {
  corrupt(raw: string): Promise<void>;
}

export type StorageFactory = () => Promise<StorageFixture>;

const SHA1 = 'a'.repeat(40);
const WHEN = '2026-11-27T00:00:00.000Z';

function makeState(): StoredState {
  return {
    schema: 1,
    dailyLog: [
      {
        id: 'log-1',
        date: WHEN,
        text: 'Se anotó la preferencia de cena del viernes',
        sources: [{ id: 'src-1', sha1: SHA1, label: 'bitácora' }],
      },
    ],
    records: [
      {
        id: 'rec-1',
        kind: 'hecho',
        statement: 'La cena del viernes es pollo',
        sources: [{ id: 'src-1', sha1: SHA1 }],
        approvedBy: 'usuario-1',
        date: WHEN,
        version: 1,
        status: 'activa',
        uses: 3,
        hits: 2,
        review: {
          reason: 'Pendiente de verificación de la fuente',
          since: WHEN,
          details: [{ sourceId: 'src-1', expected: 'pollo', observed: 'pollo' }],
        },
      },
    ],
  };
}

function makeOtherState(): StoredState {
  return {
    schema: 1,
    dailyLog: [
      {
        id: 'log-2',
        date: WHEN,
        text: 'Se anotó un cambio de menú',
        sources: [{ id: 'src-2', sha1: 'b'.repeat(40) }],
      },
    ],
    records: [
      {
        id: 'rec-2',
        kind: 'juicio',
        statement: 'Conviene cenar temprano',
        sources: [{ id: 'src-2', sha1: 'b'.repeat(40) }],
        approvedBy: 'usuario-2',
        date: WHEN,
        version: 2,
        status: 'reemplazada',
        uses: 1,
        hits: 1,
        supersedes: 'rec-1',
      },
    ],
  };
}

function sameState(a: StoredState, b: StoredState): boolean {
  try {
    assert.deepEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

function isCorruptible(fixture: StorageFixture): fixture is CorruptibleFixture {
  return 'corrupt' in fixture && typeof fixture.corrupt === 'function';
}

function withFixture(
  make: StorageFactory,
  run: (fixture: StorageFixture, t: TestContext) => Promise<void>,
): (t: TestContext) => Promise<void> {
  return async (t: TestContext): Promise<void> => {
    const fixture = await make();
    try {
      await run(fixture, t);
    } finally {
      await fixture.teardown();
    }
  };
}

export function runStorageContract(label: string, make: StorageFactory): void {
  test(`${label}: load en vacío devuelve null`, withFixture(make, async ({ storage }) => {
    assert.equal(await storage.load(), null);
  }));

  test(`${label}: roundtrip save y load conserva todos los campos`, withFixture(make, async ({ storage }) => {
    const state = makeState();
    assertValidState(state);
    await storage.save(state);
    const loaded = await storage.load();
    assert.ok(loaded);
    assert.deepEqual(loaded, state);
    assert.deepEqual(loaded.records[0]?.review, state.records[0]?.review);
    assert.deepEqual(loaded.dailyLog[0]?.sources, state.dailyLog[0]?.sources);
  }));

  test(`${label}: save sobrescribe el estado anterior`, withFixture(make, async ({ storage }) => {
    await storage.save(makeState());
    const replacement: StoredState = { schema: 1, dailyLog: [], records: [] };
    await storage.save(replacement);
    assert.deepEqual(await storage.load(), replacement);
  }));

  test(`${label}: load devuelve copias aisladas`, withFixture(make, async ({ storage }) => {
    const state = makeState();
    await storage.save(state);

    const loaded = await storage.load();
    assert.ok(loaded);
    const mutable = loaded as unknown as {
      records: { statement: string; sources: { label?: string }[] }[];
      dailyLog: unknown[];
    };
    mutable.records[0]!.statement = 'modificado sin guardar';
    mutable.records[0]!.sources[0]!.label = 'modificada sin guardar';
    mutable.dailyLog.pop();

    assert.deepEqual(await storage.load(), state);
  }));

  test(`${label}: dos save concurrentes dejan un estado íntegro`, withFixture(make, async ({ storage }) => {
    const first = makeState();
    const second = makeOtherState();
    await Promise.all([storage.save(first), storage.save(second)]);

    const loaded = await storage.load();
    assert.ok(loaded);
    assertValidState(loaded);
    assert.equal(loaded.records.length, 1);
    assert.equal(loaded.dailyLog.length, 1);
    assert.ok(
      sameState(loaded, first) || sameState(loaded, second),
      'el estado final debe ser uno de los dos estados guardados',
    );
  }));

  test(`${label}: datos corruptos producen un error tipado`, withFixture(make, async (fixture, t) => {
    if (!isCorruptible(fixture)) {
      t.skip('este adaptador no permite inyectar datos corruptos');
      return;
    }

    await fixture.corrupt('{ json inválido');
    await assert.rejects(
      () => fixture.storage.load(),
      (error: unknown) => isCuratedMemoryError(error, 'corrupt'),
    );

    await fixture.corrupt(JSON.stringify({ schema: 2, dailyLog: [], records: [] }));
    await assert.rejects(
      () => fixture.storage.load(),
      (error: unknown) => isCuratedMemoryError(error, 'corrupt'),
    );
  }));
}
