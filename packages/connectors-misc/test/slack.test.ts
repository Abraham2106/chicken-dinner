// Cliente Slack (chat.postMessage y conversations.history) contra un servidor
 // HTTP falso con node:http. Slack responde 200 con ok=false: se tipa como error.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SlackClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'slack_token_de_prueba_no_real';
type Mode = 'ok' | 'slack_error' | 'malformed' | 'bad_cursor';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: SlackClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    const path = pathOf(request);
    if (mode === 'malformed') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
      return;
    }
    if (path === '/chat.postMessage') {
      if (mode === 'slack_error') {
        sendJson(response, 200, { ok: false, error: `canal inválido ${token}` });
        return;
      }
      sendJson(response, 200, {
        ok: true,
        channel: 'C1',
        ts: '1700000000.000100',
        message: { type: 'message', text: 'hola' },
      });
      return;
    }
    if (path === '/conversations.history') {
      if (mode === 'slack_error') {
        sendJson(response, 200, { ok: false, error: `token incorrecto ${token}` });
        return;
      }
      if (mode === 'bad_cursor') {
        sendJson(response, 200, { ok: true, messages: [], has_more: true });
        return;
      }
      sendJson(response, 200, {
        ok: true,
        messages: [{
          type: 'message',
          ts: '1700000000.000099',
          text: 'anterior',
          user: 'U1',
          bot_id: 'B1',
          thread_ts: '1700000000.000000',
          reply_count: 2,
          reactions: [{ name: 'ojos', count: 3 }],
        }],
        has_more: true,
        response_metadata: { next_cursor: 'cursor_2' },
        pin_count: 1,
      });
      return;
    }
    sendJson(response, 404, { error: 'ruta no encontrada' });
  });
  client = new SlackClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('Slack contra servidor falso', () => {
  it('postMessage envía el cuerpo y lee channel/ts', async () => {
    mode = 'ok';
    const result = await client.postMessage({
      channel: 'C1',
      text: 'hola',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'hola' } }],
      threadTs: '1700000000.000000',
      replyBroadcast: true,
      unfurlLinks: false,
      parse: 'none',
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/chat.postMessage');
    assert.equal(request.headers['authorization'], `Bearer ${token}`);
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['thread_ts'], '1700000000.000000');
    assert.equal(sent['reply_broadcast'], true);
    assert.equal(sent['unfurl_links'], false);
    assert.equal(sent['parse'], 'none');
    assert.deepEqual(result, { ok: true, channel: 'C1', ts: '1700000000.000100', text: 'hola' });
  });

  it('history usa query string y normaliza mensajes y reacciones', async () => {
    mode = 'ok';
    const result = await client.history({
      channel: 'C1',
      limit: 10,
      oldest: '1700000000',
      inclusive: true,
      includeAllMetadata: true,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    const url = new URL(request.url, 'http://servidor.falso');
    assert.equal(url.pathname, '/conversations.history');
    assert.equal(url.searchParams.get('channel'), 'C1');
    assert.equal(url.searchParams.get('include_all_metadata'), 'true');
    assert.equal(result.hasMore, true);
    assert.equal(result.nextCursor, 'cursor_2');
    assert.equal(result.pinCount, 1);
    assert.equal(result.messages[0]?.botId, 'B1');
    assert.deepEqual(result.messages[0]?.reactions, [{ name: 'ojos', count: 3 }]);
  });

  it('valida channel, contenido y limit sin llamar al servidor', async () => {
    const before = server.requests.length;
    await assertTypedFailure(() => client.postMessage({ channel: '' }), 'invalid_request');
    await assertTypedFailure(() => client.postMessage({ channel: 'C1' }), 'invalid_request');
    await assertTypedFailure(() => client.history({ channel: 'C1', limit: 1000 }), 'invalid_request');
    assert.equal(server.requests.length, before);
  });

  it('ok=false se convierte en api_error sin filtrar la credencial', async () => {
    mode = 'slack_error';
    const error = await assertTypedFailure(
      () => client.postMessage({ channel: 'C1', text: 'hola' }),
      'api_error',
    );
    assertNoSecret(error, token);
    await assertTypedFailure(() => client.history({ channel: 'C1' }), 'api_error');
  });

  it('JSON roto y has_more sin cursor son errores malformed', async () => {
    mode = 'malformed';
    await assertTypedFailure(() => client.history({ channel: 'C1' }), 'malformed');
    mode = 'bad_cursor';
    await assertTypedFailure(() => client.history({ channel: 'C1' }), 'malformed');
  });
});
