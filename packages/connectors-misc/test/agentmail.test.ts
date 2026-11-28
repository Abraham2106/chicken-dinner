// Cliente AgentMail contra un servidor HTTP falso (node:http).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { AgentMailClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'agentmail_token_de_prueba_no_real';
const message = {
  inbox_id: 'inbox_1',
  thread_id: 'thread_1',
  message_id: 'msg_1',
  labels: ['inbox'],
  timestamp: '2026-11-27T10:00:00Z',
  from: 'origen@ejemplo.test',
  to: ['destino@ejemplo.test'],
  subject: 'Asunto',
  text: 'Cuerpo',
};
type Mode = 'ok' | 'unauthorized' | 'malformed';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: AgentMailClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    const path = pathOf(request);
    if (mode === 'unauthorized') {
      sendJson(response, 403, { message: `sin acceso ${token}` });
      return;
    }
    if (mode === 'malformed') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
      return;
    }
    if (path === '/inboxes/inbox_1/messages/send') {
      sendJson(response, 200, { message_id: 'msg_2', thread_id: 'thread_2' });
      return;
    }
    if (path === '/inboxes/inbox_1/messages' && request.method === 'GET') {
      sendJson(response, 200, { count: 1, messages: [message], next_page_token: 'page_2' });
      return;
    }
    if (path === '/inboxes/inbox_1/messages/msg_1') {
      sendJson(response, 200, message);
      return;
    }
    sendJson(response, 404, { error: 'ruta no encontrada' });
  });
  client = new AgentMailClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('AgentMail contra servidor falso', () => {
  it('send publica en la ruta del inbox y devuelve los ids', async () => {
    mode = 'ok';
    const result = await client.send({
      inboxId: 'inbox_1',
      to: ['destino@ejemplo.test'],
      subject: 'Asunto',
      text: 'Cuerpo',
      cc: 'copia@ejemplo.test',
      replyTo: 'respuesta@ejemplo.test',
      trackOpens: true,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/inboxes/inbox_1/messages/send');
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.deepEqual(sent['to'], ['destino@ejemplo.test']);
    assert.equal(sent['cc'], 'copia@ejemplo.test');
    assert.equal(sent['reply_to'], 'respuesta@ejemplo.test');
    assert.equal(sent['track_opens'], true);
    assert.deepEqual(result, { messageId: 'msg_2', threadId: 'thread_2' });
  });

  it('listMessages codifica los filtros como parámetros de consulta', async () => {
    mode = 'ok';
    const result = await client.listMessages({
      inboxId: 'inbox_1',
      limit: 10,
      labels: ['inbox'],
      ascending: false,
      includeSpam: false,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    const url = new URL(request.url, 'http://servidor.falso');
    assert.equal(url.pathname, '/inboxes/inbox_1/messages');
    assert.equal(url.searchParams.get('limit'), '10');
    assert.equal(url.searchParams.get('labels'), 'inbox');
    assert.equal(url.searchParams.get('ascending'), 'false');
    assert.equal(url.searchParams.get('include_spam'), 'false');
    assert.equal(result.count, 1);
    assert.equal(result.messages[0]?.inboxId, 'inbox_1');
    assert.equal(result.nextPageToken, 'page_2');
  });

  it('getMessage normaliza los campos snake_case', async () => {
    mode = 'ok';
    const result = await client.getMessage('inbox_1', 'msg_1');
    assert.equal(result.messageId, 'msg_1');
    assert.equal(result.threadId, 'thread_1');
    assert.deepEqual(result.to, ['destino@ejemplo.test']);
  });

  it('rechaza inbox vacío y segmentos con traversal', async () => {
    const before = server.requests.length;
    await assertTypedFailure(
      () => client.send({ inboxId: '', to: 'x@ejemplo.test' }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.getMessage('inbox/1', 'msg_1'),
      'invalid_request',
    );
    assert.equal(server.requests.length, before);
  });

  it('403 y JSON roto son errores tipados sin credencial', async () => {
    mode = 'unauthorized';
    const error = await assertTypedFailure(
      () => client.getMessage('inbox_1', 'msg_1'),
      'auth',
    );
    assertNoSecret(error, token);
    mode = 'malformed';
    await assertTypedFailure(() => client.getMessage('inbox_1', 'msg_1'), 'malformed');
  });
});
