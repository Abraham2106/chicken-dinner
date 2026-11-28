import { it } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLog, GENESIS_HASH, type AuditSink } from '../src/audit.ts';
import { emptyCounter, type CounterStore } from '../src/budget.ts';

export interface CounterStoreFixture { store: CounterStore; close?: () => void }
export interface AuditSinkFixture { sink: AuditSink; close?: () => void }

export function counterStoreContract(name: string, create: () => CounterStoreFixture): void {
  it(`${name}: initializes new counters and persists updates`, async () => {
    const { store, close } = create();
    try {
      const result = await store.transact(['alpha'], (current) => {
        assert.deepEqual(current, [emptyCounter()]);
        return { next: [{ committed: { calls: 2, tokens: 3, usd: 0.25 }, held: { calls: 1, tokens: 0, usd: 0 } }], result: 'saved' };
      });
      assert.equal(result, 'saved');
      const reread = await store.transact(['alpha'], (current) => ({ next: null, result: current[0] }));
      assert.deepEqual(reread, { committed: { calls: 2, tokens: 3, usd: 0.25 }, held: { calls: 1, tokens: 0, usd: 0 } });
    } finally { close?.(); }
  });
  it(`${name}: rolls back callback failures without writes`, async () => {
    const { store, close } = create();
    try {
      await assert.rejects(store.transact(['first', 'second'], () => { throw new Error('abort'); }), /abort/);
      const rows = await store.transact(['first', 'second'], (current) => ({ next: null, result: current }));
      assert.deepEqual(rows, [emptyCounter(), emptyCounter()]);
    } finally { close?.(); }
  });
  it(`${name}: updates several keys as one operation`, async () => {
    const { store, close } = create();
    try {
      await store.transact(['a', 'b'], (rows) => ({
        next: rows.map((row) => ({ committed: { ...row.committed, calls: row.committed.calls + 1 }, held: row.held })),
        result: undefined,
      }));
      const calls = await store.transact(['a', 'b'], (rows) => ({ next: null, result: rows.map((row) => row.committed.calls) }));
      assert.deepEqual(calls, [1, 1]);
    } finally { close?.(); }
  });
}

export function auditSinkContract(name: string, create: () => AuditSinkFixture): void {
  it(`${name}: appends ordered entries and reopens a valid chain`, async () => {
    const { sink, close } = create();
    try {
      const log = await AuditLog.open(sink);
      const first = await log.record({ kind: 'tool.invoke', name: 'contract-one', subject: {}, outcome: 'allow', stage: 'allowed', ruleId: null, reason: 'ok' });
      const second = await log.record({ kind: 'tool.invoke', name: 'contract-two', subject: {}, outcome: 'deny', stage: 'policy', ruleId: 'blocked', reason: 'denied' });
      assert.equal(first.seq, 1);
      assert.equal(first.prevHash, GENESIS_HASH);
      assert.equal(second.seq, 2);
      assert.deepEqual(await log.verify(), { ok: true, length: 2 });
      assert.deepEqual((await sink.readAll()).map((entry) => entry.seq), [1, 2]);
      assert.deepEqual(await (await AuditLog.open(sink)).verify(), { ok: true, length: 2 });
    } finally { close?.(); }
  });
}
