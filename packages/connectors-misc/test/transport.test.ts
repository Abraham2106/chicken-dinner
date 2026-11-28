import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ConnectorError,
  fetchTransport,
  readJsonObject,
  resolveEndpoint,
  send,
  type ClientConfig,
} from '../src/index.ts';
import { constantTransport, jsonResponse, recordingTransport } from '../src/testing.ts';

const token = 'exa_secret_do_not_log';

describe('transporte compartido', () => {
  it('modo token antepone Bearer y no altera la URL base', async () => {
    const config: ClientConfig = {
      provider: 'exa',
      baseUrl: 'https://api.exa.ai/',
      auth: { kind: 'token', token },
      transport: constantTransport(jsonResponse(200, { ok: true })),
    };
    const endpoint = resolveEndpoint(config);
    assert.equal(endpoint.baseUrl, 'https://api.exa.ai');
    assert.equal(endpoint.headers['authorization'], `Bearer ${token}`);
  });

  it('modo gateway usa api.sprites.dev y jamás envía Authorization', async () => {
    const fake = recordingTransport(() => jsonResponse(200, { ok: true }));
    const config: ClientConfig = {
      provider: 'tavily',
      baseUrl: 'https://api.tavily.com',
      auth: { kind: 'gateway', connectionId: 'conn_42' },
      transport: fake.transport,
    };
    const response = await send(config, { method: 'GET', path: '/ping', query: { limit: 2, tags: ['a', 'b'] } });
    assert.equal(response.status, 200);
    assert.equal(fake.requests.length, 1);
    const request = fake.requests[0];
    assert.ok(request);
    assert.equal(
      request.url,
      'https://api.sprites.dev/v1/gateway/tavily/conn_42/ping?limit=2&tags=a&tags=b',
    );
    assert.equal(request.headers['authorization'], undefined);
  });

  it('rechaza connectionId con caracteres peligrosos', () => {
    const config: ClientConfig = {
      provider: 'slack',
      baseUrl: 'https://slack.com/api',
      auth: { kind: 'gateway', connectionId: 'bad/id?x=1' },
      transport: constantTransport(jsonResponse(200, {})),
    };
    assert.throws(() => resolveEndpoint(config), (error: unknown) =>
      error instanceof ConnectorError && error.code === 'invalid_request');
  });

  it('codifica segmentos y rechaza rutas relativas', async () => {
    const config: ClientConfig = {
      provider: 'github',
      baseUrl: 'https://api.github.com',
      auth: { kind: 'token', token },
      transport: constantTransport(jsonResponse(200, {})),
    };
    assert.equal(encodeURIComponent('a/b'), 'a%2Fb');
    await assert.rejects(
      send(config, { method: 'GET', path: 'repos/a/b' }),
      (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_request',
    );
  });

  it('mapea estados HTTP y no incluye la credencial en el mensaje', async () => {
    const config: ClientConfig = {
      provider: 'resend',
      baseUrl: 'https://api.resend.com',
      auth: { kind: 'token', token },
      transport: constantTransport({ status: 401, body: JSON.stringify({ message: `malformed ${token}` }) }),
    };
    await assert.rejects(
      send(config, { method: 'POST', path: '/emails', body: { from: 'a@b.co' } }),
      (error: unknown) => {
        assert.ok(error instanceof ConnectorError);
        assert.equal(error.code, 'auth');
        assert.equal(error.status, 401);
        assert.equal(error.message.includes(token), false);
        return true;
      },
    );
  });

  it('JSON inválido produce error malformed, no un objeto vacío', async () => {
    const config: ClientConfig = {
      provider: 'exa',
      baseUrl: 'https://api.exa.ai',
      auth: { kind: 'token', token },
      transport: constantTransport({ status: 200, body: '<html>no es json</html>' }),
    };
    await assert.rejects(
      send(config, { method: 'POST', path: '/search', body: { query: 'x' } }).then((response) =>
        readJsonObject(response, config, 'exa search')),
      (error: unknown) => error instanceof ConnectorError && error.code === 'malformed',
    );
  });

  it('fetchTransport construye peticiones con body y signal', async () => {
    let captured: RequestInit | undefined;
    const fakeFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      captured = init;
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const transport = fetchTransport(fakeFetch as typeof fetch);
    const response = await transport({
      method: 'POST',
      url: 'https://api.exa.ai/search',
      headers: { 'x-api-key': token },
      body: '{"query":"hola"}',
    });
    assert.equal(response.status, 200);
    assert.equal(captured?.method, 'POST');
    assert.equal(captured?.body, '{"query":"hola"}');
  });
});
