import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { createMemoryAuditSink } from '../src/testing.ts';
import { createMemoryCounterStore } from '../src/budget.ts';
import { SqliteAuditSink, SqliteCounterStore } from '../src/sqlite.ts';
import { auditSinkContract, counterStoreContract } from './contract.ts';

counterStoreContract('memoria', () => ({ store: createMemoryCounterStore() }));
auditSinkContract('memoria', () => ({ sink: createMemoryAuditSink() }));

counterStoreContract('SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-counter-contract-'));
  const store = new SqliteCounterStore(join(dir, 'db.sqlite'));
  return { store, close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
});
auditSinkContract('SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-audit-contract-'));
  const sink = new SqliteAuditSink(join(dir, 'db.sqlite'));
  return { sink, close: () => { sink.close(); rmSync(dir, { recursive: true, force: true }); } };
});
