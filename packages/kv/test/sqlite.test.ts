import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { KvError } from '../src/errors.ts';
import { createKvStore } from '../src/store.ts';
import { SQLITE_MIGRATIONS, SqliteDriver, openSqliteKv } from '../src/adapters/sqlite.ts';
import { createManualClock } from '../src/testing.ts';
import { runContract } from './contract.ts';

const tempDirs: string[] = [];
function tempDb(name = 'kv.sqlite'): string {
  const dir = mkdtempSync(join(tmpdir(), 'kv-test-'));
  tempDirs.push(dir);
  return join(dir, name);
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

runContract('node:sqlite', async () => {
  const clock = createManualClock(1_000);
  const store = await openSqliteKv({ clock: clock.now, sweepIntervalMs: 0 });
  return {
    store,
    advance: (ms: number) => clock.advance(ms),
    cleanup: () => store.close(),
  };
});

runContract('node:sqlite en archivo WAL', async () => {
  const clock = createManualClock(1_000);
  const store = await openSqliteKv({ path: tempDb('contract.sqlite'), clock: clock.now, sweepIntervalMs: 0 });
  return {
    store,
    advance: (ms: number) => clock.advance(ms),
    cleanup: () => store.close(),
  };
});

describe('node:sqlite (específico)', () => {
  it('usa modo WAL en archivos y deja el esquema versionado en kv_schema', async () => {
    const path = tempDb();
    const store = await openSqliteKv({ path, sweepIntervalMs: 0 });
    await store.set(['x'], 1);
    await store.close();
    const raw = new DatabaseSync(path);
    try {
      const mode = raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
      assert.equal(mode.journal_mode, 'wal');
      const versions = raw.prepare('SELECT version, name FROM kv_schema ORDER BY version').all();
      assert.deepEqual(
        versions.map((row) => row['version']),
        SQLITE_MIGRATIONS.map((m) => m.version),
      );
    } finally {
      raw.close();
    }
  });

  it('persiste entradas y versionstamps al reabrir el archivo', async () => {
    const path = tempDb();
    const first = await openSqliteKv({ path, sweepIntervalMs: 0 });
    const vs = await first.set(['persist', 'me'], { ok: true });
    await first.atomic().sum(['count'], 5).commit();
    await first.close();

    const second = await openSqliteKv({ path, sweepIntervalMs: 0 });
    try {
      const entry = await second.get(['persist', 'me']);
      assert.deepEqual(entry?.value, { ok: true });
      assert.equal(entry?.versionstamp, vs);
      assert.equal((await second.get(['count']))?.value, 5n);
      const next = await second.set(['after'], 1);
      assert.ok(next > vs, 'el contador de versionstamps sobrevive al reinicio');
    } finally {
      await second.close();
    }
  });

  it('rechaza una base con un esquema más nuevo que el código', async () => {
    const path = tempDb();
    const driver = new SqliteDriver({ path, sweepIntervalMs: 0 });
    await driver.close();
    const raw = new DatabaseSync(path);
    raw.prepare('INSERT INTO kv_schema (version, name, applied_at) VALUES (?, ?, ?)').run(99, 'futuro', 0);
    raw.close();
    assert.throws(
      () => new SqliteDriver({ path, sweepIntervalMs: 0 }),
      (error: unknown) => error instanceof KvError && error.code === 'migration',
    );
  });

  it('el barrido borra las entradas expiradas y conserva el resto', async () => {
    const path = tempDb();
    const clock = createManualClock(0);
    const driver = new SqliteDriver({ path, clock: clock.now, sweepIntervalMs: 0 });
    const store = createKvStore(driver, { clock: clock.now });
    await store.set(['e', 1], 1, { expireIn: 10 });
    await store.set(['e', 2], 2, { expireIn: 1000 });
    await store.set(['e', 3], 3);
    clock.advance(10);
    assert.equal(await driver.sweep(), 1);
    assert.equal(await driver.sweep(), 0, 'un segundo barrido no encuentra nada');
    assert.equal((await store.get(['e', 2]))?.value, 2);
    assert.equal((await store.get(['e', 3]))?.value, 3);
    await store.close();
  });

  it('una operación posterior a close lanza closed', async () => {
    const driver = new SqliteDriver({ sweepIntervalMs: 0 });
    await driver.close();
    await assert.rejects(driver.read([new Uint8Array([2, 97, 0])]), (error: unknown) => {
      return error instanceof KvError && error.code === 'closed';
    });
  });

  it('reporta los fallos del barrido periódico mediante onSweepError', async () => {
    const expected = new Error('fallo de barrido inyectado');
    let reportFailure!: (error: unknown) => void;
    const reported = new Promise<unknown>((resolve) => { reportFailure = resolve; });
    const driver = new SqliteDriver({
      sweepIntervalMs: 5,
      onSweepError: reportFailure,
    });
    Object.defineProperty(driver, 'sweep', {
      value: () => Promise.reject(expected),
    });

    try {
      assert.equal(await reported, expected);
    } finally {
      await driver.close();
    }
  });
});
