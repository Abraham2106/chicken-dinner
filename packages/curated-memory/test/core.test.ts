// Contrato del servicio de memoria curada: semántica del log, promoción,
// linaje, puertas y serialización de escrituras. Sin red real.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createCuratedMemory } from '../src/core.ts';
import { isCuratedMemoryError } from '../src/errors.ts';
import { createManualClock, createMemoryStorage } from '../src/testing.ts';
import type { MemoryRecord, SourceRef, StoredState } from '../src/types.ts';

const SHA1_A = 'a'.repeat(40);
const SHA1_B = 'b'.repeat(40);
const SHA1_C = 'c'.repeat(40);
const FECHA = '2026-01-01T00:00:00.000Z';

function source(id = 's1', sha1 = SHA1_A): SourceRef {
  return { id, sha1 };
}

function propose(statement: string, sources: readonly SourceRef[] = [source()]) {
  return { kind: 'hecho' as const, statement, sources, approvedBy: 'probador' };
}

function record(id: string, statement: string, extras: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id,
    kind: 'hecho',
    statement,
    sources: [source()],
    approvedBy: 'probador',
    date: FECHA,
    version: 1,
    status: 'activa',
    uses: 0,
    hits: 0,
    ...extras,
  };
}

function seed(records: readonly MemoryRecord[]): StoredState {
  return { schema: 1, dailyLog: [], records: [...records] };
}

function clockAt(iso: string = FECHA): () => string {
  const clock = createManualClock(iso);
  return () => clock.now();
}

test('promote denegado por la puerta lanza gate_denied y no escribe', async () => {
  const storage = createMemoryStorage();
  let saves = 0;
  const espiado = {
    name: 'espiado',
    load: () => storage.load(),
    save: async (state: StoredState) => {
      saves += 1;
      await storage.save(state);
    },
  };
  const memory = createCuratedMemory({
    storage: espiado,
    entryGate: { evaluate: () => ({ ok: false, reason: 'sin evidencia' }) },
  });

  await assert.rejects(
    memory.promote(propose('afirmación sin evidencia')),
    (error: unknown) => isCuratedMemoryError(error, 'gate_denied'),
  );
  assert.equal(saves, 0);
  assert.deepEqual((await memory.state()).records, []);
});

test('el log diario es append-only y no promueve registros por sí solo', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });

  await memory.appendDailyLog({ text: 'nota sin fuentes' });
  await memory.appendDailyLog({ text: 'nota con fuente', sources: [source()] });

  const log = await memory.dailyLog();
  assert.equal(log.length, 2);
  assert.deepEqual(
    log.map((entry) => entry.text),
    ['nota sin fuentes', 'nota con fuente'],
  );
  assert.ok(log[0]?.id);
  assert.equal(log[0]?.date, FECHA);
  assert.deepEqual((await memory.state()).records, []);
});

test('replace conserva el registro anterior y sube la versión', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });
  const first = await memory.promote(propose('sensor roto'));

  const result = await memory.replace(first.id, propose('sensor reparado'));

  assert.equal(result.previous.id, first.id);
  assert.equal(result.previous.status, 'reemplazada');
  assert.equal(result.record.version, 2);
  assert.equal(result.record.supersedes, first.id);
  assert.equal(result.record.status, 'activa');
  assert.equal((await memory.get(first.id))?.status, 'reemplazada');
  assert.equal((await memory.list()).length, 2);
  await assert.rejects(
    memory.replace(first.id, propose('otra vez')),
    (error: unknown) => isCuratedMemoryError(error, 'conflict'),
  );
  await assert.rejects(
    memory.replace('no-existe', propose('nada')),
    (error: unknown) => isCuratedMemoryError(error, 'not_found'),
  );
});

test('deprecate conserva el registro y no permite deprecar dos veces', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });
  const promoted = await memory.promote(propose('dato viejo'));

  const deprecated = await memory.deprecate(promoted.id, 'fuente retirada');

  assert.equal(deprecated.status, 'deprecada');
  assert.equal(deprecated.deprecationReason, 'fuente retirada');
  assert.equal((await memory.get(promoted.id))?.status, 'deprecada');
  assert.equal((await memory.list()).length, 1);
  await assert.rejects(
    memory.deprecate(promoted.id, 'otra razón'),
    (error: unknown) => isCuratedMemoryError(error, 'conflict'),
  );
  await assert.rejects(
    memory.deprecate(promoted.id, '   '),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});

test('recordUse incrementa usos y solo cuenta aciertos', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });
  const promoted = await memory.promote(propose('dato fiable'));

  await memory.recordUse(promoted.id, 'acierto');
  const updated = await memory.recordUse(promoted.id, 'fallo');

  assert.equal(updated.uses, 2);
  assert.equal(updated.hits, 1);
  await memory.deprecate(promoted.id, 'ya no aplica');
  await assert.rejects(
    memory.recordUse(promoted.id, 'acierto'),
    (error: unknown) => isCuratedMemoryError(error, 'conflict'),
  );
});

test('recall excluye revisados y respeta el límite', async () => {
  const reviewed = record('r1', 'alfa revisada', {
    review: { reason: 'fuente cambiada', since: FECHA, details: [] },
  });
  const active = record('r2', 'alfa disponible');
  const marginal = record('r3', 'beta irrelevante');
  const memory = createCuratedMemory({
    storage: createMemoryStorage(seed([reviewed, active, marginal])),
    exitGate: { evaluate: () => ({ ok: true }) },
  });

  const found = await memory.recall('alfa', { limit: 1 });
  assert.deepEqual(
    found.map((item) => item.id),
    ['r2'],
  );
  const all = await memory.recall('alfa');
  assert.ok(!all.some((item) => item.id === 'r1'));
  assert.deepEqual(
    all.map((item) => item.id),
    ['r2', 'r3'],
  );
  assert.equal((await memory.list({ includeReviewed: false })).length, 2);
  await assert.rejects(
    memory.recall('alfa', { limit: 0 }),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});

test('un error del exitGate se propaga, no se convierte en lista vacía', async () => {
  const boom = new Error('fallo del gate de salida');
  const memory = createCuratedMemory({
    storage: createMemoryStorage(seed([record('r1', 'alfa')])),
    exitGate: {
      evaluate: () => {
        throw boom;
      },
    },
  });

  await assert.rejects(memory.recall('alfa'), (error: unknown) => error === boom);
});

test('un error del entryGate se propaga, no se convierte en denegación', async () => {
  const boom = new Error('fallo del gate de entrada');
  const memory = createCuratedMemory({
    storage: createMemoryStorage(),
    entryGate: {
      evaluate: () => {
        throw boom;
      },
    },
  });

  await assert.rejects(memory.promote(propose('alfa')), (error: unknown) => error === boom);
  assert.deepEqual((await memory.state()).records, []);
});

test('el linaje marca solo a quien cita y markForReview persiste el estado', async () => {
  const storage = createMemoryStorage();
  const memory = createCuratedMemory({ storage, now: clockAt() });
  const citing = await memory.promote(propose('usa s1', [source('s1', SHA1_A)]));
  const other = await memory.promote(propose('usa s2', [source('s2', SHA1_B)]));

  const report = await memory.checkLineage([
    { id: 's1', sha1: SHA1_C },
    { id: 's2', sha1: SHA1_B },
  ]);
  const marked = await memory.markForReview(report);

  assert.deepEqual(marked, [citing.id]);
  assert.ok((await memory.get(citing.id))?.review);
  assert.equal((await memory.get(other.id))?.review, undefined);
  const reloaded = createCuratedMemory({ storage });
  assert.ok((await reloaded.get(citing.id))?.review);

  const cleared = await memory.clearReview(citing.id);
  assert.equal(cleared.review, undefined);
  assert.equal((await reloaded.get(citing.id))?.review, undefined);
});

test('renderMarkdown usa el reloj de la instancia y muestra los registros', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });
  const statement = 'marcador markdown único';
  await memory.promote(propose(statement));

  const markdown = await memory.renderMarkdown();

  assert.equal(typeof markdown, 'string');
  assert.ok(markdown.includes(statement));
  assert.ok(markdown.length > 0);
});

test('get de un id inexistente devuelve null', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage() });
  assert.equal(await memory.get('no-existe'), null);
});

test('load null se trata como estado vacío solo en lectura', async () => {
  const storage = createMemoryStorage();
  const memory = createCuratedMemory({ storage });

  assert.deepEqual(await memory.state(), { schema: 1, dailyLog: [], records: [] });
  assert.deepEqual(await memory.dailyLog(), []);
  assert.equal(await storage.load(), null);
});

test('las escrituras concurrentes no se pierden', async () => {
  const memory = createCuratedMemory({ storage: createMemoryStorage(), now: clockAt() });

  await Promise.all(
    Array.from({ length: 25 }, (_, index) => memory.appendDailyLog({ text: `nota ${index}` })),
  );
  const promoted = await Promise.all(
    Array.from({ length: 8 }, (_, index) => memory.promote(propose(`hecho ${index}`))),
  );

  assert.equal((await memory.dailyLog()).length, 25);
  assert.equal((await memory.list()).length, 8);
  assert.equal(new Set(promoted.map((item) => item.id)).size, 8);
});
