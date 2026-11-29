import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFileInvitePort, createMemoryInvitePort, createMemoryWorkerPort, WorkerPermissionError } from '../src/index.ts';
import { inviteContract } from './contract.ts';

test('la invitación en disco cumple el contrato y rechaza firmas de otra llave', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'standing-invite-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const factory = () => createFileInvitePort({ stateDir });
  await inviteContract(factory, 'real');
  const other = createMemoryInvitePort(Buffer.alloc(32, 1));
  const { token } = await other.issue({
    ownerId: 'b', agentId: 'visitor', services: ['books'], capUsd: 20, expiresAt: '2099-01-01T00:00:00Z',
  });
  assert.deepEqual(await (await factory()).verify(token, { service: 'books', now: 0 }), { ok: false, reason: 'tampered' });
});

test('H-049 el worker rechaza entradas heredadas incluso con permiso direct', async () => {
  const worker = createMemoryWorkerPort({});
  await assert.rejects(worker.run({ service: 'constructor', input: {}, permission: 'direct', catalog: {} }), WorkerPermissionError);
});
