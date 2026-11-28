// Cliente Resend contra un servidor HTTP falso (node:http).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ResendClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'resend_token_de_prueba_no_real';
type Mode = 'ok' | 'unauthorized' | 'malformed';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: ResendClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    if (pathOf(request) !== '/emails') {
      sendJson(response, 404, { error: 'ruta no encontrada' });
      return;
    }
    if (mode === 'unauthorized') {
      sendJson(response, 401, { message: `clave rechazada ${token}` });
      return;
    }
    if (mode === 'malformed') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
      return;
    }
    sendJson(response, 200, { id: 'email_1' });
  });
  client = new ResendClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('Resend contra servidor falso', () => {
  it('sendEmail serializa direcciones, etiquetas, adjuntos e idempotencia', async () => {
    mode = 'ok';
    const result = await client.sendEmail({
      from: 'remitente@ejemplo.test',
      to: ['a@ejemplo.test', 'b@ejemplo.test'],
      subject: 'Hola',
      html: '<b>hola</b>',
      replyTo: 'respuesta@ejemplo.test',
      scheduledAt: '2026-11-28T10:00:00Z',
      tags: [{ name: 'origen', value: 'hacksgiving' }],
      attachments: [{ filename: 'a.txt', content: 'YQ==', contentType: 'text/plain' }],
      idempotencyKey: 'clave-idem-1',
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(request.headers['authorization'], `Bearer ${token}`);
    assert.equal(request.headers['idempotency-key'], 'clave-idem-1');
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.deepEqual(sent['to'], ['a@ejemplo.test', 'b@ejemplo.test']);
    assert.equal(sent['reply_to'], 'respuesta@ejemplo.test');
    assert.equal(sent['scheduled_at'], '2026-11-28T10:00:00Z');
    assert.deepEqual(sent['tags'], [{ name: 'origen', value: 'hacksgiving' }]);
    const attachments = sent['attachments'] as Record<string, unknown>[];
    assert.equal(attachments[0]?.['content_type'], 'text/plain');
    assert.deepEqual(result, { id: 'email_1' });
  });

  it('acepta una sola dirección y omite la cabecera de idempotencia', async () => {
    mode = 'ok';
    await client.sendEmail({
      from: 'remitente@ejemplo.test',
      to: 'una@ejemplo.test',
      subject: 'Hola',
      text: 'texto',
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(request.headers['idempotency-key'], undefined);
    assert.equal((JSON.parse(request.body) as Record<string, unknown>)['to'], 'una@ejemplo.test');
  });

  it('valida remitente, asunto y clave de idempotencia antes de enviar', async () => {
    const before = server.requests.length;
    await assertTypedFailure(
      () => client.sendEmail({ from: '', to: 'a@b.co', subject: 'x' }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.sendEmail({ from: 'a@b.co', to: 'a@b.co', subject: '' }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.sendEmail({ from: 'a@b.co', to: 'a@b.co', subject: 'x', idempotencyKey: '' }),
      'invalid_request',
    );
    assert.equal(server.requests.length, before);
  });

  it('401 y JSON roto son errores tipados sin credencial', async () => {
    mode = 'unauthorized';
    const error = await assertTypedFailure(
      () => client.sendEmail({ from: 'a@b.co', to: 'a@b.co', subject: 'x' }),
      'auth',
    );
    assertNoSecret(error, token);
    mode = 'malformed';
    await assertTypedFailure(
      () => client.sendEmail({ from: 'a@b.co', to: 'a@b.co', subject: 'x' }),
      'malformed',
    );
  });
});
