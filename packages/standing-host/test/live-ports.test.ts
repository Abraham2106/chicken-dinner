import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFileInvitePort, createMemorySleepPort } from '../../standing-ports/src/index.ts';
import { createManualClockSource } from '../../sprite-runtime/src/testing.ts';
import { listConnectors } from '../../sprites-gateway/src/index.ts';
import { startFakeServer } from '../../sprites-gateway/src/testing.ts';
import { parseStandingConfig } from '../src/config.ts';
import { createGatewayPorts } from '../src/connectors.ts';
import { createPersistentHost } from '../src/runtime.ts';
import { createFileStateStore } from '../src/state.ts';

test('el arranque confirma cada ID en el gateway falso y señala cómo activar uno faltante', async (t) => {
  const config = parseStandingConfig({
    profile: 'live', role: 'host', agent: { ownerId: 'A', agentId: 'host' },
    stateDir: 'state', listen: { port: 8080 }, services: { catalog: 'read' },
    ports: { reasoner: 'real', continuity: 'real', journal: 'real', judge: 'real', worker: 'real', sleep: 'real' },
    connectors: { ollama: 'conn-a', pinecone: 'conn-b', box: 'conn-c', openrouter: 'conn-d', apify: 'conn-e' },
    ollama: { model: 'gpt-oss:20b' }, pinecone: { indexName: 'standing-continuity' }, box: { folderId: 'folder' },
    jev: { provider: 'openrouter', model: 'typesafe/jev-router' },
    apify: { actors: { catalog: 'apify/website-content-crawler' }, startUrl: 'https://example.com/' },
  }, '.');
  assert.ok(config.profile === 'live' && config.role === 'host');
  assert.equal(config.realSleep, true);
  let list = { connections: [], available: [{ provider: 'ollama', setup_url: 'https://fly.io/setup?token=omit' }] } as {
    connections: { gateway_base_url: string }[];
    available: { provider: string; setup_url: string }[];
  };
  const fake = await startFakeServer((request, response) => {
    assert.equal(request.url, '/v1/gateway/list');
    assert.equal(request.headers.authorization, undefined);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(list));
  });
  t.after(() => fake.close());
  const discover = () => listConnectors({ url: fake.url + '/v1/gateway/list' });
  await assert.rejects(createGatewayPorts({ reasoner: config.real.reasoner }, discover), /ports\.reasoner:.*https:\/\/fly\.io\/setup$/);
  list = { available: [], connections: Object.values(config.real).map(({ provider, connectionId }) =>
    ({ gateway_base_url: `https://api.sprites.dev/v1/gateway/${provider}/${connectionId}` })) };
  const originalFetch = globalThis.fetch;
  let ollamaStatus = 200;
  t.mock.method(globalThis, 'fetch', async (input: URL | RequestInfo, init?: RequestInit) => {
    if (String(input).startsWith(fake.url)) return originalFetch(input, init);
    assert.equal(String(input), 'https://api.sprites.dev/v1/gateway/ollama/conn-a/api/chat');
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    assert.equal(JSON.parse(String(init?.body)).model, 'gpt-oss:20b');
    if (ollamaStatus !== 200) return Response.json({ error: 'upstream error' }, { status: ollamaStatus });
    return Response.json({ model: 'gpt-oss:20b', message: { role: 'assistant', content: 'resultado' }, done: true });
  });
  const ports = await createGatewayPorts(config.real, discover);
  assert.deepEqual(Object.keys(ports).sort(),
    ['continuity', 'journal', 'judge', 'reasoner', 'worker']);
  assert.deepEqual(await ports.reasoner?.reason({ instruction: 'resume', privateContext: 'libro' }), { text: 'resultado', origin: 'real' });
  ollamaStatus = 402;
  const fallback = await ports.reasoner?.reason({ instruction: 'resume', privateContext: 'historia privada' });
  assert.equal(fallback?.origin, 'simulated');
  assert.ok(fallback?.text && !fallback.text.includes('historia privada'));
  ollamaStatus = 503;
  await assert.rejects(ports.reasoner!.reason({ instruction: 'resume', privateContext: 'libro' }), { status: 503 });
  assert.deepEqual(await createGatewayPorts({}, async () => { throw new Error('discovery called for doubles'); }), {});
});

test('sueño de 8 h y arranque en frío consolidan una vez antes de atender, incluso con peticiones simultáneas', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'standing-wake-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const clock = createManualClockSource(Date.parse('2026-11-28T12:00:00Z'));
  const sleep = createMemorySleepPort(() => new Date(clock.wallMs()));
  const visitor = { ownerId: 'visitor-owner', agentId: 'visitor' };
  const options = { stateDir, clock, sleep, agent: { ownerId: 'host-owner', agentId: 'host' }, services: { catalog: 'read' } as const };
  const invite = await createFileInvitePort(options);
  const { token } = await invite.issue({ ...visitor, services: ['catalog'], capUsd: 1, expiresAt: '2026-12-01T00:00:00Z' });
  let host = await createPersistentHost(options);
  const request = (interactionId: string) => host.handleRequest({ interactionId, token, visitor, service: 'catalog', requestText: 'books', adopted: true });
  await request('before');
  clock.advanceBoth(60_000);
  await request('awake');
  assert.equal((await sleep.list()).length, 0);
  clock.sleep(8 * 3_600_000);
  await Promise.all([request('first'), request('second')]);
  let state = await createFileStateStore(stateDir).load();
  assert.equal((await sleep.list()).length, 1);
  assert.equal(state.host.events.filter((entry) => entry.kind === 'decay').length, 1);
  assert.match(state.journal.find((line) => line.includes('decay during consolidation')) ?? '', /\[simulated\]$/);
  assert.ok(state.host.events.findIndex((entry) => entry.kind === 'decay') < state.host.events.findIndex((entry) => entry.id === 'first'));
  clock.reboot();
  host = await createPersistentHost(options);
  await request('cold');
  state = await createFileStateStore(stateDir).load();
  assert.equal((await sleep.list()).length, 2);
  assert.equal(state.journal.filter((line) => line.includes('Wake consolidation')).length, 2);
  assert.ok(state.journal.some((line) => line.includes('diff against checkpoint sleep-1')));
});
