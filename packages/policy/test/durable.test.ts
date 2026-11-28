import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteAuditSink, SqliteCounterStore } from '../src/sqlite.ts';
import { HotPolicy } from '../src/hot-policy.ts';
import { BudgetManager } from '../src/budget.ts';
import { AuditLog } from '../src/audit.ts';
import { ApprovalQueue } from '../src/approval.ts';
import { createNetworkGuard } from '../src/network.ts';
import { requestPinned, requestPinnedWithRedirects } from '../src/pinned-http.ts';

it('SQLite counters and pending holds survive reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-'));
  try {
    const path = join(dir, 'policy.db');
    const store = new SqliteCounterStore(path);
    const rules = [{ id: 'one', scope: 'global' as const, window: 'day' as const, limit: { calls: 1 } }];
    const manager1 = new BudgetManager({ rules, store });
    const hold = await manager1.reserve({});
    assert.equal(hold.ok, true);
    if (!hold.ok) return;
    store.close();
    const store2 = new SqliteCounterStore(path);
    const manager2 = new BudgetManager({ rules, store: store2 });
    assert.equal((await manager2.reserve({})).ok, false);
    await manager2.settle(hold.reservation.id);
    assert.equal((await manager2.reserve({})).ok, false);
    store2.close();
    const queue1 = new ApprovalQueue({ sqlitePath: path });
    const pending = queue1.create({ kind: 'payment.spend', summary: 'x', subject: {} });
    queue1.closeStore();
    const queue2 = new ApprovalQueue({ sqlitePath: path });
    assert.equal(queue2.get(pending.id)?.status, 'pending');
    queue2.closeStore();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('SQLite audit rotates verified segments and opens from the latest checkpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-audit-'));
  try {
    const path = join(dir, 'audit.db');
    const sink = new SqliteAuditSink(path);
    const log = await AuditLog.open(sink);
    for (let i = 0; i < 260; i++) {
      await log.record({ kind: 'tool.invoke', name: `tool-${i}`, subject: {}, outcome: 'allow', stage: 'allowed', ruleId: null, reason: 'ok' });
    }
    assert.equal(await sink.rotate(256), 256);
    assert.equal(await sink.archiveCount(), 1);
    assert.deepEqual(await log.verify(), { ok: true, length: 260 });
    sink.close();
    const reopenedSink = new SqliteAuditSink(path);
    const reopened = await AuditLog.open(reopenedSink);
    assert.equal((await reopened.record({ kind: 'tool.invoke', name: 'last', subject: {}, outcome: 'allow', stage: 'allowed', ruleId: null, reason: 'ok' })).seq, 261);
    assert.equal((await reopened.page(255, 3)).map((entry) => entry.seq).join(','), '256,257,258');
    reopenedSink.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('pinned HTTP requests connect to the validated address and validate each redirect', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { location: `http://evil.test:${(server.address() as { port: number }).port}/secret` }).end();
    } else response.end(`${request.headers.host}|${request.socket.remoteAddress}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const guard = createNetworkGuard({ allowHosts: ['srv.test'], schemes: ['http'], ports: [port], allowPrivate: true }, async (host) => {
    if (host === 'srv.test') return ['127.0.0.1'];
    if (host === 'evil.test') return ['93.184.216.34'];
    throw new Error('unresolved');
  });
  try {
    const response = await requestPinned(guard, `http://srv.test:${port}/`);
    assert.equal(response.address, '127.0.0.1');
    assert.match(new TextDecoder().decode(response.body), new RegExp(`srv\\.test:${port}\\|127\\.0\\.0\\.1`));
    await assert.rejects(requestPinnedWithRedirects(guard, `http://srv.test:${port}/redirect`), /fuera de la allowlist/);
  } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});

it('hot policy keeps the active policy when reload validation fails', () => {
  const manager = new HotPolicy({ id: 'v1', version: 1, rules: [] });
  assert.throws(() => manager.reload({ id: 'bad', version: 2, rules: [] }));
  assert.equal(manager.current.id, 'v1');
  assert.equal(manager.reloadJson('{"id":"v2","version":1,"rules":[]}').id, 'v2');
});
