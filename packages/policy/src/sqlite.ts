import { DatabaseSync } from 'node:sqlite';
import { emptyCounter, type Counter, type CounterStore, type Reservation, type TransactResult } from './budget.ts';
import { GENESIS_HASH, hashBody, verifyChain, verifyChainTail, type AuditEntry, type AuditSink, type ChainCheck } from './audit.ts';


export class SqliteCounterStore implements CounterStore {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS policy_counters (key TEXT PRIMARY KEY, committed TEXT NOT NULL, held TEXT NOT NULL); CREATE TABLE IF NOT EXISTS policy_reservations (id TEXT PRIMARY KEY, reservation TEXT NOT NULL, expires_at INTEGER NOT NULL)');
  }
  async loadReservations(): Promise<Reservation[]> {
    return (this.db.prepare('SELECT reservation FROM policy_reservations ORDER BY expires_at').all() as { reservation: string }[])
      .map(({ reservation }) => JSON.parse(reservation) as Reservation);
  }
  async saveReservation(reservation: Reservation): Promise<void> {
    this.db.prepare('INSERT INTO policy_reservations(id,reservation,expires_at) VALUES(?,?,?)').run(
      reservation.id, JSON.stringify(reservation), reservation.expiresAt,
    );
  }
  async deleteReservation(id: string): Promise<void> {
    this.db.prepare('DELETE FROM policy_reservations WHERE id = ?').run(id);
  }
  async expiredReservations(now: number): Promise<Reservation[]> {
    return (this.db.prepare('SELECT reservation FROM policy_reservations WHERE expires_at <= ? ORDER BY expires_at').all(now) as { reservation: string }[])
      .map(({ reservation }) => JSON.parse(reservation) as Reservation);
  }
  async counterSnapshot(): Promise<ReadonlyMap<string, Counter>> {
    const rows = this.db.prepare('SELECT key, committed, held FROM policy_counters ORDER BY key').all() as { key: string; committed: string; held: string }[];
    return new Map(rows.map((row) => [row.key, {
      committed: JSON.parse(row.committed) as Counter['committed'],
      held: JSON.parse(row.held) as Counter['held'],
    }]));
  }
  async pruneCounters(keep: (key: string, counter: Counter) => boolean): Promise<number> {
    const rows = this.db.prepare('SELECT key, committed, held FROM policy_counters').all() as { key: string; committed: string; held: string }[];
    const remove = rows.filter((row) => !keep(row.key, {
      committed: JSON.parse(row.committed) as Counter['committed'],
      held: JSON.parse(row.held) as Counter['held'],
    }));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const del = this.db.prepare('DELETE FROM policy_counters WHERE key = ?');
      for (const row of remove) del.run(row.key);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return remove.length;
  }
  async removeCounters(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const remove = this.db.prepare('DELETE FROM policy_counters WHERE key = ?');
      let count = 0;
      for (const key of new Set(keys)) count += Number(remove.run(key).changes);
      this.db.exec('COMMIT');
      return count;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async reservationCount(): Promise<number> {
    const row = this.db.prepare('SELECT count(*) AS count FROM policy_reservations').get() as { count: number };
    return row.count;
  }
  async releaseExpiredReservations(now: number): Promise<number> {
    const expired = await this.expiredReservations(now);
    if (expired.length === 0) return 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const read = this.db.prepare('SELECT committed, held FROM policy_counters WHERE key = ?');
      const write = this.db.prepare('UPDATE policy_counters SET held = ? WHERE key = ?');
      const remove = this.db.prepare('DELETE FROM policy_reservations WHERE id = ?');
      for (const reservation of expired) {
        for (const key of reservation.keys) {
          const row = read.get(key) as { committed: string; held: string } | undefined;
          if (row === undefined) continue;
          const held = JSON.parse(row.held) as Counter['held'];
          const amount = reservation.amount;
          const next = {
            calls: Math.max(0, held.calls - amount.calls),
            tokens: Math.max(0, held.tokens - amount.tokens),
            usd: Math.max(0, Math.round((held.usd - amount.usd) * 1e9) / 1e9),
          };
          write.run(JSON.stringify(next), key);
        }
        remove.run(reservation.id);
      }
      this.db.exec('COMMIT');
      return expired.length;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async transact<T>(keys: readonly string[], fn: (current: readonly Counter[]) => TransactResult<T>): Promise<T> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const read = this.db.prepare('SELECT committed, held FROM policy_counters WHERE key = ?');
      const current = keys.map((key) => {
        const row = read.get(key) as { committed: string; held: string } | undefined;
        return row ? { committed: JSON.parse(row.committed) as Counter['committed'], held: JSON.parse(row.held) as Counter['held'] } : emptyCounter();
      });
      const { next, result } = fn(current);
      if (next !== null) {
        if (next.length !== keys.length) throw new Error('transact: tamaño distinto de claves');
        const write = this.db.prepare('INSERT INTO policy_counters(key, committed, held) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET committed=excluded.committed, held=excluded.held');
        keys.forEach((key, i) => {
          const counter = next[i];
          if (!counter) throw new Error('transact: contador ausente');
          write.run(key, JSON.stringify(counter.committed), JSON.stringify(counter.held));
        });
      }
      this.db.exec('COMMIT');
      return result;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close(): void { this.db.close(); }
}

export class SqliteAuditSink implements AuditSink {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS policy_audit (seq INTEGER PRIMARY KEY, entry TEXT NOT NULL); CREATE TABLE IF NOT EXISTS policy_audit_snapshot (id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL, hash TEXT NOT NULL, entry TEXT NOT NULL); CREATE TABLE IF NOT EXISTS policy_audit_archive (first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL, first_hash TEXT NOT NULL, last_hash TEXT NOT NULL, entries TEXT NOT NULL, PRIMARY KEY(first_seq,last_seq))');
  }
  async append(entry: AuditEntry): Promise<void> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const active = this.db.prepare('SELECT seq, entry FROM policy_audit ORDER BY seq DESC LIMIT 1').get() as { seq: number; entry: string } | undefined;
      const archived = this.db.prepare('SELECT last_seq AS seq,last_hash AS hash FROM policy_audit_archive ORDER BY last_seq DESC LIMIT 1').get() as { seq: number; hash: string } | undefined;
      const head = active === undefined
        ? archived ?? { seq: 0, hash: GENESIS_HASH }
        : (() => { const last = JSON.parse(active.entry) as AuditEntry; return { seq: active.seq, hash: last.hash }; })();
      const check = verifyChainTail([entry], head);
      if (!check.ok) throw new Error(`append de auditoría inválido: ${check.reason}`);
      this.db.prepare('INSERT INTO policy_audit(seq, entry) VALUES(?, ?)').run(entry.seq, JSON.stringify(entry));
      if (entry.seq % 256 === 0) this.db.prepare('INSERT INTO policy_audit_snapshot(id,seq,hash,entry) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq,hash=excluded.hash,entry=excluded.entry').run(entry.seq, entry.hash, JSON.stringify(entry));
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async readAll(): Promise<readonly AuditEntry[]> {
    const archived = await this.readArchive();
    const active = (this.db.prepare('SELECT entry FROM policy_audit ORDER BY seq').all() as { entry: string }[])
      .map(({ entry }) => JSON.parse(entry) as AuditEntry);
    return [...archived, ...active];
  }
  async readPage(afterSeq = 0, limit = 100): Promise<AuditEntry[]> {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new RangeError('afterSeq debe ser un entero no negativo');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) throw new RangeError('limit debe estar entre 1 y 10000');
    const archivedRows = this.db.prepare('SELECT entries FROM policy_audit_archive WHERE last_seq > ? ORDER BY first_seq')
      .all(afterSeq) as { entries: string }[];
    const historic = archivedRows.flatMap(({ entries }) => JSON.parse(entries) as AuditEntry[])
      .filter((entry) => entry.seq > afterSeq);
    const active = (this.db.prepare('SELECT entry FROM policy_audit WHERE seq > ? ORDER BY seq LIMIT ?').all(afterSeq, limit) as { entry: string }[])
      .map(({ entry }) => JSON.parse(entry) as AuditEntry);
    return [...historic, ...active].sort((a, b) => a.seq - b.seq).slice(0, limit);
  }
  async readRange(firstSeq: number, lastSeq: number): Promise<AuditEntry[]> {
    if (!Number.isSafeInteger(firstSeq) || firstSeq < 1 || !Number.isSafeInteger(lastSeq) || lastSeq < firstSeq) {
      throw new RangeError('el rango de secuencia no es válido');
    }
    const archived = this.db.prepare('SELECT entries FROM policy_audit_archive WHERE last_seq >= ? AND first_seq <= ? ORDER BY first_seq').all(firstSeq, lastSeq) as { entries: string }[];
    const historic = archived.flatMap(({ entries }) => JSON.parse(entries) as AuditEntry[])
      .filter((entry) => entry.seq >= firstSeq && entry.seq <= lastSeq);
    const active = this.db.prepare('SELECT entry FROM policy_audit WHERE seq BETWEEN ? AND ? ORDER BY seq').all(firstSeq, lastSeq) as { entry: string }[];
    return [...historic, ...active.map(({ entry }) => JSON.parse(entry) as AuditEntry)].sort((a, b) => a.seq - b.seq);
  }
  async archiveRanges(): Promise<Array<{ firstSeq: number; lastSeq: number; firstHash: string; lastHash: string }>> {
    return this.db.prepare('SELECT first_seq AS firstSeq,last_seq AS lastSeq,first_hash AS firstHash,last_hash AS lastHash FROM policy_audit_archive ORDER BY first_seq').all() as Array<{ firstSeq: number; lastSeq: number; firstHash: string; lastHash: string }>;
  }
  async activeCount(): Promise<number> {
    return (this.db.prepare('SELECT count(*) AS count FROM policy_audit').get() as { count: number }).count;
  }
  async integrityCheck(): Promise<string[]> {
    return (this.db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]).map((row) => row.integrity_check);
  }
  async archiveCount(): Promise<number> {
    return (this.db.prepare('SELECT count(*) AS count FROM policy_audit_archive').get() as { count: number }).count;
  }
  async archivedEntryCount(): Promise<number> {
    const row = this.db.prepare('SELECT coalesce(sum(last_seq-first_seq+1),0) AS count FROM policy_audit_archive').get() as { count: number };
    return row.count;
  }
  async latestSequence(): Promise<number> {
    const active = (this.db.prepare('SELECT max(seq) AS seq FROM policy_audit').get() as { seq: number | null }).seq;
    if (active !== null) return active;
    const archive = (this.db.prepare('SELECT max(last_seq) AS seq FROM policy_audit_archive').get() as { seq: number | null }).seq;
    return archive ?? 0;
  }
  async query(options: {
    afterSeq?: number;
    beforeSeq?: number;
    from?: number;
    to?: number;
    kind?: AuditEntry['kind'];
    outcome?: AuditEntry['outcome'];
    stage?: AuditEntry['stage'];
    subject?: { key: 'user' | 'agent' | 'tool' | 'run'; value: string };
    limit?: number;
  } = {}): Promise<AuditEntry[]> {
    const after = options.afterSeq ?? 0;
    const before = options.beforeSeq ?? Number.MAX_SAFE_INTEGER;
    const limit = options.limit ?? 100;
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(before) || before < after) {
      throw new RangeError('rango de secuencia inválido');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) throw new RangeError('limit debe estar entre 1 y 10000');
    const candidates = await this.readRange(Math.max(1, after + 1), before);
    return candidates.filter((entry) =>
      (options.from === undefined || entry.at >= options.from)
      && (options.to === undefined || entry.at <= options.to)
      && (options.kind === undefined || entry.kind === options.kind)
      && (options.outcome === undefined || entry.outcome === options.outcome)
      && (options.stage === undefined || entry.stage === options.stage)
      && (options.subject === undefined || entry.subject[options.subject.key] === options.subject.value),
    ).slice(0, limit);
  }
  async checkpoint(): Promise<{ busy: number; log: number; checkpointed: number }> {
    const row = this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number; log: number; checkpointed: number };
    return row;
  }
  async verify(): Promise<ChainCheck> { return verifyChain(await this.readAll()); }
  async openHead(): Promise<{ seq: number; hash: string }> {
    const snapshot = await this.snapshot();
    if (snapshot === undefined) {
      const entries = await this.readAll();
      const check = verifyChain(entries);
      if (!check.ok) throw new Error(`cadena de auditoría rota en ${check.index}: ${check.reason}`);
      const last = entries.at(-1);
      return last === undefined ? { seq: 0, hash: GENESIS_HASH } : { seq: last.seq, hash: last.hash };
    }
    const row = this.db.prepare('SELECT entry FROM policy_audit_snapshot WHERE id=1').get() as { entry: string } | undefined;
    if (row === undefined) throw new Error('snapshot de auditoría incompleto');
    const entry = JSON.parse(row.entry) as AuditEntry;
    if (entry.seq !== snapshot.seq || entry.hash !== snapshot.hash || hashBody({
      seq: entry.seq, at: entry.at, kind: entry.kind, name: entry.name, subject: entry.subject,
      outcome: entry.outcome, stage: entry.stage, ruleId: entry.ruleId, reason: entry.reason, prevHash: entry.prevHash,
    }) !== entry.hash) throw new Error('snapshot de auditoría inválido');
    const tail = (this.db.prepare('SELECT entry FROM policy_audit WHERE seq > ? ORDER BY seq').all(snapshot.seq) as { entry: string }[])
      .map(({ entry: encoded }) => JSON.parse(encoded) as AuditEntry);
    const check = verifyChainTail(tail, snapshot);
    if (!check.ok) throw new Error(`cadena de auditoría rota en ${check.index}: ${check.reason}`);
    return tail.at(-1) === undefined ? snapshot : { seq: tail.at(-1)!.seq, hash: tail.at(-1)!.hash };
  }
  async snapshot(): Promise<{ seq: number; hash: string } | undefined> {
    const row = this.db.prepare('SELECT seq, hash FROM policy_audit_snapshot WHERE id=1').get() as { seq: number; hash: string } | undefined;
    return row;
  }
  async rotate(throughSeq: number): Promise<number> {
    if (!Number.isSafeInteger(throughSeq) || throughSeq < 1) throw new RangeError('throughSeq debe ser positivo');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = this.db.prepare('SELECT entry FROM policy_audit WHERE seq <= ? ORDER BY seq').all(throughSeq) as { entry: string }[];
      const entries = rows.map(({ entry }) => JSON.parse(entry) as AuditEntry);
      if (entries.length === 0) { this.db.exec('COMMIT'); return 0; }
      const check = verifyChain(entries);
      if (!check.ok) throw new Error(`cadena inválida antes de rotar: ${check.reason}`);
      const first = entries[0];
      const last = entries[entries.length - 1];
      if (!first || !last) throw new Error('rango de auditoría vacío');
      this.db.prepare('INSERT INTO policy_audit_archive(first_seq,last_seq,first_hash,last_hash,entries) VALUES(?,?,?,?,?)')
        .run(first.seq, last.seq, first.hash, last.hash, JSON.stringify(entries));
      this.db.prepare('DELETE FROM policy_audit WHERE seq <= ?').run(last.seq);
      this.db.prepare('INSERT INTO policy_audit_snapshot(id,seq,hash,entry) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq,hash=excluded.hash,entry=excluded.entry')
        .run(last.seq, last.hash, JSON.stringify(last));
      this.db.exec('COMMIT');
      return entries.length;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async readArchive(): Promise<AuditEntry[]> {
    const rows = this.db.prepare('SELECT entries FROM policy_audit_archive ORDER BY first_seq').all() as { entries: string }[];
    return rows.flatMap(({ entries }) => JSON.parse(entries) as AuditEntry[]);
  }
  async verifyStorage(): Promise<ChainCheck> {
    const combined = await this.readAll();
    const check = verifyChain(combined);
    if (!check.ok) return check;
    const snap = await this.snapshot();
    if (snap !== undefined) {
      const entry = combined[snap.seq - 1];
      if (entry === undefined || entry.hash !== snap.hash) return { ok: false, index: snap.seq - 1, reason: 'snapshot no coincide con la cadena' };
    }
    return check;
  }
  close(): void { this.db.close(); }
}

export interface SqlitePolicyDiagnostics {
  integrity: string[];
  counters: number;
  reservations: number;
  expiredReservations: number;
  activeAuditEntries: number;
  archivedAuditEntries: number;
  auditArchives: number;
  audit: ChainCheck;
}

export class SqlitePolicyInspector {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path, { readOnly: true });
  }
  async diagnose(now = Date.now()): Promise<SqlitePolicyDiagnostics> {
    const integrity = (this.db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[])
      .map((row) => row.integrity_check);
    const count = (table: string): number => {
      const row = this.db.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number };
      return row.count;
    };
    const counters = count('policy_counters');
    const reservations = count('policy_reservations');
    const expiredReservations = (this.db.prepare('SELECT count(*) AS count FROM policy_reservations WHERE expires_at <= ?').get(now) as { count: number }).count;
    const activeRows = this.db.prepare('SELECT entry FROM policy_audit ORDER BY seq').all() as { entry: string }[];
    const archiveRows = this.db.prepare('SELECT entries FROM policy_audit_archive ORDER BY first_seq').all() as { entries: string }[];
    const archived = archiveRows.flatMap(({ entries }) => JSON.parse(entries) as AuditEntry[]);
    const active = activeRows.map(({ entry }) => JSON.parse(entry) as AuditEntry);
    return {
      integrity,
      counters,
      reservations,
      expiredReservations,
      activeAuditEntries: active.length,
      archivedAuditEntries: archived.length,
      auditArchives: archiveRows.length,
      audit: verifyChain([...archived, ...active]),
    };
  }
  async counterRows(): Promise<Array<{ key: string; counter: Counter }>> {
    return (this.db.prepare('SELECT key, committed, held FROM policy_counters ORDER BY key').all() as Array<{ key: string; committed: string; held: string }>).map((row) => ({
      key: row.key,
      counter: {
        committed: JSON.parse(row.committed) as Counter['committed'],
        held: JSON.parse(row.held) as Counter['held'],
      },
    }));
  }
  async reservations(): Promise<Reservation[]> {
    return (this.db.prepare('SELECT reservation FROM policy_reservations ORDER BY expires_at').all() as { reservation: string }[])
      .map(({ reservation }) => JSON.parse(reservation) as Reservation);
  }
  async auditPage(afterSeq = 0, limit = 100): Promise<AuditEntry[]> {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new RangeError('afterSeq debe ser no negativo');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) throw new RangeError('limit debe estar entre 1 y 10000');
    const archives = this.db.prepare('SELECT entries FROM policy_audit_archive WHERE last_seq > ? ORDER BY first_seq').all(afterSeq) as { entries: string }[];
    const prior = archives.flatMap(({ entries }) => JSON.parse(entries) as AuditEntry[]).filter((entry) => entry.seq > afterSeq);
    const rows = this.db.prepare('SELECT entry FROM policy_audit WHERE seq > ? ORDER BY seq LIMIT ?').all(afterSeq, limit) as { entry: string }[];
    const current = rows.map(({ entry }) => JSON.parse(entry) as AuditEntry);
    return [...prior, ...current].sort((a, b) => a.seq - b.seq).slice(0, limit);
  }
  close(): void { this.db.close(); }
}

