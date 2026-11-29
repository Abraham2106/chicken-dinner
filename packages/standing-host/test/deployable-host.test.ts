import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFileInvitePort } from '../../standing-ports/src/index.ts';
import { parseStandingConfig } from '../src/config.ts';
import { createPersistentHost } from '../src/runtime.ts';
import { createFileStateStore } from '../src/state.ts';
import { createHttpTransport, RequestError } from '../src/transport.ts';

test('el host HTTP restaura el estado y deduplica peticiones concurrentes y tras reinicio', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'standing-host-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const agent = { ownerId: 'account-a', agentId: 'host' };
  const visitor = { ownerId: 'account-b', agentId: 'visitor' };
  const options = { stateDir, agent, services: { catalog: 'read' } as const };
  const configPath = join(stateDir, 'config.json');
  await writeFile(configPath, JSON.stringify({ ...options, profile: 'live', role: 'host', listen: { port: 0 } }));
  const invite = await createFileInvitePort(options);
  const { token } = await invite.issue({
    ...visitor, services: ['catalog'], capUsd: 20, expiresAt: '2099-01-01T00:00:00Z',
  });
  const request = { visitor, token, service: 'catalog', requestText: 'catalog books', interactionId: 'first', amountUsd: 1, adopted: true };
  const start = async () => {
    const entry = fileURLToPath(new URL('../src/main.ts', import.meta.url));
    const child = spawn(process.execPath, [entry, 'serve', '--config', configPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(child, 'exit');
    const close = async () => {
      child.kill();
      await exited;
    };
    const port = await Promise.race([
      (async () => {
        let output = '';
        for await (const chunk of child.stdout) {
          output += chunk;
          const port = /puerto (\d+)\r?\n/.exec(output)?.[1];
          if (port) return port;
        }
        throw new Error('El host cerró stdout antes de indicar su puerto');
      })(),
      exited.then(() => { throw new Error('El host terminó antes de anunciar su puerto'); }),
    ]).catch(async (error: unknown) => {
      await close();
      throw error;
    });
    const hostUrl = `http://127.0.0.1:${port}`;
    return { close, hostUrl, client: createHttpTransport({ hostUrl }) };
  };
  const first = await start();
  try {
    assert.equal((await fetch(first.hostUrl + '/health')).status, 200);
    assert.equal((await fetch(first.hostUrl + '/request', { method: 'POST', body: JSON.stringify(request) })).status, 401);
    await assert.rejects(first.client.send({ ...request, token: token + 'x' }), { status: 403 });
    assert.equal((await fetch(first.hostUrl + '/request', {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'á'.repeat(33_000),
    })).status, 413);
    const [trace, duplicate] = await Promise.all([first.client.send(request), first.client.send(request)]);
    assert.deepEqual(duplicate, trace);
    assert.equal(trace.payment?.decision, 'approval');
    assert.equal(trace.steps.find((step) => step.name === 'Llega')?.origin, 'real');
    assert.equal(trace.steps.find((step) => step.name === 'Responde')?.origin, 'simulated');
    assert.equal(trace.origin, 'simulated');
    const state = createFileStateStore(stateDir);
    assert.equal((await state.load()).host.events.length, 1);
    assert.equal((await state.load()).walletBonds.events.length, 1);
    assert.equal((await state.load()).continuity.length, 1);
    assert.ok(!(await readFile(join(stateDir, 'standing-state.json'), 'utf8')).includes(token));
    await first.close();

    const restarted = await start();
    try {
      assert.deepEqual(await restarted.client.send(request), trace);
      await assert.rejects(restarted.client.send({ ...request, amountUsd: 2 }), { status: 409 });
      assert.equal((await restarted.client.send({ ...request, interactionId: 'next' })).payment?.decision, 'recorded');
      await restarted.client.send({ ...request, interactionId: 'flag', requestText: 'entirely different words', amountUsd: undefined });
    } finally {
      await restarted.close();
    }
    const afterFlag = await start();
    try {
      const next = await afterFlag.client.send({ ...request, interactionId: 'after-flag' });
      assert.equal(next.payment?.decision, 'approval');
      assert.equal(next.payment?.reason, 'continuity-flag requires human approval');
      const secondInvitePort = await createFileInvitePort(options);
      assert.equal(await secondInvitePort.revoke(token), true);
      assert.deepEqual(await invite.verify(token, { service: 'catalog', now: new Date() }), { ok: false, reason: 'revoked' });
      await assert.rejects(afterFlag.client.send(request), { status: 403 });
    } finally {
      await afterFlag.close();
    }
  } finally {
    await first.close().catch(() => undefined);
  }
  await writeFile(join(stateDir, 'standing-state.json'), '{"version":');
  await assert.rejects(createPersistentHost(options), /standing-state\.json/);
});

test('el cliente reintenta un fallo de red con el mismo cuerpo y no reintenta 4xx', async () => {
  const bodies: unknown[] = [];
  const client = createHttpTransport({
    hostUrl: 'https://standing.example',
    async fetcher(_url, options) {
      bodies.push(options?.body);
      if (bodies.length === 1) throw new TypeError('connection reset');
      return new Response('{}', { status: 403 });
    },
  });
  await assert.rejects(client.send({
    token: 'test', visitor: { ownerId: 'b', agentId: 'visitor' }, interactionId: 'same', service: 'catalog', requestText: 'books',
  }), (error: unknown) => error instanceof RequestError && error.status === 403);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.ok(!String(bodies[0]).includes('token'));
});

test('la configuración offline se acepta, live exige campos por puerto y rechaza credenciales', () => {
  assert.deepEqual(parseStandingConfig({ profile: 'offline' }, '.'), { profile: 'offline' });
  const base = { profile: 'live', role: 'host', agent: { ownerId: 'a', agentId: 'host' } };
  assert.throws(() => parseStandingConfig({ ...base, ports: { judge: 'real' } }, '.'), /jev.provider/);
  assert.throws(() => parseStandingConfig({ ...base, ports: { payments: 'real' } }, '.'), /ports.payments/);
  assert.throws(() => parseStandingConfig({ ...base, ollama: { auth: { kind: 'token' } } }, '.'), /auth/);
  assert.throws(() => parseStandingConfig({ ...base, auth: { kind: 'token' } }, '.'), /auth/);
});
