// Adapter node:sqlite (módulo nativo de Node 24, sin dependencias).
// Referencia: https://nodejs.org/api/sqlite.html (DatabaseSync, StatementSync, exec, prepare)
//             https://www.sqlite.org/wal.html (modo WAL)
//             https://www.sqlite.org/lang_returning.html (UPDATE ... RETURNING)
//             https://www.sqlite.org/lang_transaction.html (BEGIN IMMEDIATE)
//
// Diseño:
//  - Tabla kv_entries WITHOUT ROWID con clave BLOB: SQLite compara BLOBs con memcmp,
//    así que el orden de la tabla es el orden de bytes de las claves tupla.
//  - Modo WAL para lecturas concurrentes desde otros procesos y busy_timeout de 5 s.
//  - Todas las operaciones van por una cola interna: la conexión tiene una sola
//    transacción abierta a la vez y ninguna operación ve escrituras a medio hacer.
//  - Expiración perezosa (el facade filtra) y barrido periódico que borra lo expirado.
//  - Migraciones versionadas en kv_schema. Una base con esquema más nuevo que el código
//    se rechaza en lugar de tocarla.

import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { KvError } from '../errors.ts';
import type { DriverFeatures, KvDriver, ScanRange, ScanRow } from '../driver.ts';
import { formatVersionstamp, runAtomic, type AtomicPlan, type AtomicTx, type RawEntry, type WriteOp } from '../engine.ts';
import { createKvStore } from '../store.ts';
import type { AtomicResult, KvStore, Versionstamp } from '../types.ts';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly statements: readonly string[];
}

export const SQLITE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'entries',
    statements: [
      `CREATE TABLE IF NOT EXISTS kv_entries (
         key BLOB PRIMARY KEY NOT NULL,
         value BLOB NOT NULL,
         versionstamp TEXT NOT NULL,
         expires_at INTEGER
       ) WITHOUT ROWID`,
      `CREATE TABLE IF NOT EXISTS kv_meta (
         name TEXT PRIMARY KEY NOT NULL,
         value INTEGER NOT NULL
       )`,
      `INSERT OR IGNORE INTO kv_meta (name, value) VALUES ('versionstamp', 0)`,
    ],
  },
  {
    version: 2,
    name: 'expiry-index',
    statements: [
      `CREATE INDEX IF NOT EXISTS kv_entries_expiry ON kv_entries (expires_at) WHERE expires_at IS NOT NULL`,
    ],
  },
];

const LEDGER_SQL = `CREATE TABLE IF NOT EXISTS kv_schema (
  version INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
)`;

export interface SqliteDriverOptions {
  // Ruta del archivo, o ":memory:" (por omisión).
  readonly path?: string;
  readonly clock?: () => number;
  // Periodo del barrido de entradas expiradas. 0 lo desactiva. Por omisión 60 s.
  readonly sweepIntervalMs?: number;
  // Recibe los fallos del barrido periódico. Si se omite, se escriben en stderr.
  readonly onSweepError?: (error: unknown) => void;
}

interface Statements {
  readonly read: StatementSync;
  readonly scanAsc: StatementSync;
  readonly scanDesc: StatementSync;
  readonly upsert: StatementSync;
  readonly remove: StatementSync;
  readonly sweep: StatementSync;
  readonly nextVersionstamp: StatementSync;
}

const FEATURES: DriverFeatures = { atomic: 'serializable', reverse: true };

export class SqliteDriver implements KvDriver {
  readonly name = 'sqlite';
  readonly features: DriverFeatures = FEATURES;
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  private readonly stmts: Statements;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(options: SqliteDriverOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.db = new DatabaseSync(options.path ?? ':memory:');
    try {
      this.db.exec('PRAGMA journal_mode = WAL');
      this.db.exec('PRAGMA busy_timeout = 5000');
      this.db.exec('PRAGMA synchronous = NORMAL');
      migrate(this.db);
      this.stmts = prepareStatements(this.db);
    } catch (error) {
      // Sin este cierre, una base rechazada deja la conexión abierta (y el archivo bloqueado en Windows).
      this.db.close();
      throw error;
    }
    const interval = options.sweepIntervalMs ?? 60_000;
    if (interval > 0) {
      this.timer = setInterval(() => {
        this.sweep().catch((error: unknown) => {
          if (options.onSweepError === undefined) {
            console.error('[kv sqlite] falló el barrido periódico de expiración', error);
            return;
          }
          try {
            options.onSweepError(error);
          } catch (callbackError) {
            console.error('[kv sqlite] falló onSweepError', callbackError);
          }
        });
      }, interval);
      this.timer.unref();
    }
  }

  async read(keys: readonly Uint8Array[]): Promise<(RawEntry | null)[]> {
    return this.exclusive(() => keys.map((key) => {
      const row = this.stmts.read.get(key);
      return row === undefined ? null : toRaw(row, ['value', 'versionstamp', 'expires_at']);
    }));
  }

  async scan(range: ScanRange, options: { reverse: boolean; limit: number }): Promise<ScanRow[]> {
    return this.exclusive(() => {
      const stmt = options.reverse ? this.stmts.scanDesc : this.stmts.scanAsc;
      return stmt.all(range.start, range.end, options.limit).map((row) => {
        const record = expectRecord(row);
        const key = record['key'];
        if (!(key instanceof Uint8Array)) throw new KvError('corrupt', 'clave no BLOB en kv_entries');
        return { key, entry: toRaw(row, ['value', 'versionstamp', 'expires_at']) };
      });
    });
  }

  async put(key: Uint8Array, value: Uint8Array, expiresAt: number | null, now: number): Promise<Versionstamp> {
    const result = await this.atomic({ checks: [], mutations: [{ type: 'set', key, value, expiresAt }] }, now);
    if (!result.ok) throw new KvError('corrupt', 'una escritura simple no puede fallar sus checks');
    return result.versionstamp;
  }

  async remove(key: Uint8Array): Promise<void> {
    await this.exclusive(() => {
      this.stmts.remove.run(key);
    });
  }

  async atomic(plan: AtomicPlan, now: number): Promise<AtomicResult> {
    return this.exclusive(async () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = await runAtomic(plan, now, this.transaction());
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    });
  }

  // Borra las entradas cuya expiración ya pasó. Devuelve cuántas filas se eliminaron.
  async sweep(): Promise<number> {
    return this.exclusive(() => Number(this.stmts.sweep.run(this.clock()).changes));
  }

  async close(): Promise<void> {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    await this.exclusive(() => {
      this.db.close();
    });
    this.closed = true;
  }

  private transaction(): AtomicTx {
    return {
      read: async (keys) =>
        keys.map((key) => {
          const row = this.stmts.read.get(key);
          return row === undefined ? null : toRaw(row, ['value', 'versionstamp', 'expires_at']);
        }),
      nextVersionstamp: async () => {
        const row = expectRecord(this.stmts.nextVersionstamp.get());
        const counter = row['value'];
        if (typeof counter !== 'number') throw new KvError('corrupt', 'contador de versionstamps ausente');
        return formatVersionstamp(BigInt(counter));
      },
      write: async (writes: readonly WriteOp[]) => {
        for (const write of writes) {
          if (write.entry === null) {
            this.stmts.remove.run(write.key);
          } else {
            const { value, versionstamp, expiresAt } = write.entry;
            this.stmts.upsert.run(write.key, value, versionstamp, expiresAt);
          }
        }
      },
    };
  }

  // Serializa las operaciones: una sola transacción abierta por conexión.
  private exclusive<T>(task: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(() => {
      if (this.closed) throw new KvError('closed', 'el adapter sqlite está cerrado');
      return task();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}

// Abre un KV sobre node:sqlite con el facade completo.
export async function openSqliteKv(options: SqliteDriverOptions = {}): Promise<KvStore> {
  const driver = new SqliteDriver(options);
  return createKvStore(driver, { clock: options.clock ?? Date.now });
}

function prepareStatements(db: DatabaseSync): Statements {
  return {
    read: db.prepare('SELECT value, versionstamp, expires_at FROM kv_entries WHERE key = ?'),
    scanAsc: db.prepare(
      'SELECT key, value, versionstamp, expires_at FROM kv_entries WHERE key >= ? AND key < ? ORDER BY key ASC LIMIT ?',
    ),
    scanDesc: db.prepare(
      'SELECT key, value, versionstamp, expires_at FROM kv_entries WHERE key >= ? AND key < ? ORDER BY key DESC LIMIT ?',
    ),
    upsert: db.prepare(
      `INSERT INTO kv_entries (key, value, versionstamp, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET
         value = excluded.value,
         versionstamp = excluded.versionstamp,
         expires_at = excluded.expires_at`,
    ),
    remove: db.prepare('DELETE FROM kv_entries WHERE key = ?'),
    sweep: db.prepare('DELETE FROM kv_entries WHERE expires_at IS NOT NULL AND expires_at <= ?'),
    nextVersionstamp: db.prepare("UPDATE kv_meta SET value = value + 1 WHERE name = 'versionstamp' RETURNING value"),
  };
}

function migrate(db: DatabaseSync): void {
  db.exec(LEDGER_SQL);
  const applied = new Map<number, string>();
  for (const row of db.prepare('SELECT version, name FROM kv_schema ORDER BY version').all()) {
    const record = expectRecord(row);
    applied.set(Number(record['version']), String(record['name']));
  }
  const latest = SQLITE_MIGRATIONS[SQLITE_MIGRATIONS.length - 1]?.version ?? 0;
  for (const version of applied.keys()) {
    if (version > latest) {
      throw new KvError('migration', `el esquema de la base (v${version}) es más nuevo que el código (v${latest})`);
    }
  }
  for (const migration of SQLITE_MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const statement of migration.statements) db.exec(statement);
      db.prepare('INSERT INTO kv_schema (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        Date.now(),
      );
      db.exec('COMMIT');
    } catch (cause) {
      db.exec('ROLLBACK');
      throw new KvError('migration', `falló la migración v${migration.version} (${migration.name})`, { cause });
    }
  }
}

function expectRecord(row: unknown): Record<string, unknown> {
  if (typeof row !== 'object' || row === null) throw new KvError('corrupt', 'fila inesperada de sqlite');
  return row as Record<string, unknown>;
}

function toRaw(row: unknown, columns: readonly ['value', 'versionstamp', 'expires_at']): RawEntry {
  const record = expectRecord(row);
  const [valueColumn, versionColumn, expiresColumn] = columns;
  const value = record[valueColumn];
  const versionstamp = record[versionColumn];
  const expiresAt = record[expiresColumn];
  if (!(value instanceof Uint8Array) || typeof versionstamp !== 'string') {
    throw new KvError('corrupt', 'fila de kv_entries con tipos inesperados');
  }
  if (expiresAt !== null && typeof expiresAt !== 'number') {
    throw new KvError('corrupt', 'expires_at con tipo inesperado');
  }
  return { value, versionstamp, expiresAt };
}
