import test from 'node:test';
import assert from 'node:assert/strict';
import { BondStore, DEFAULT_PARAMS } from '../src/index.ts';

test('H-057 owner and agent together identify each bond', () => {
  const store = new BondStore(DEFAULT_PARAMS);
  const bob = { agentId: 'shop', ownerId: 'Bob' };
  const carol = { agentId: 'shop', ownerId: 'Carol' };
  const host = { agentId: 'host', ownerId: 'Standing' };
  store.append({ id: 'bob-shop', at: '2026-11-28T12:00:00.000Z', from: host, to: bob, fromOwner: host.ownerId, toOwner: bob.ownerId, origin: 'seeded', cause: 'Bob used result', kind: 'interaction', adopted: 1, outcome: 1, failed: 0 });
  const bobW = store.get(host, bob)?.W;
  store.append({ id: 'carol-shop', at: '2026-11-28T12:00:01.000Z', from: host, to: carol, fromOwner: host.ownerId, toOwner: carol.ownerId, origin: 'seeded', cause: 'Carol did not use result', kind: 'interaction', adopted: 0, outcome: 0, failed: 0 });
  assert.equal(store.get(host, bob)?.W, bobW);
  assert.equal(store.get(host, carol)?.W, 0);
  assert.notEqual(store.get(host, bob)?.key, store.get(host, carol)?.key);
  assert.equal(store.list().length, 2);
});
