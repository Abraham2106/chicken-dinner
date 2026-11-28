import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import {
  SPRITES_GATEWAY_BASE,
  fetchTransport,
  getHeader,
  resolveEndpoint,
  type HttpTransport,
} from '../src/transport.ts';
import { startFakeServer } from '../src/testing.ts';

describe('resolveEndpoint', () => {
  it('modo gateway usa la URL de Sprites sin Authorization', () => {
    const endpoint = resolveEndpoint({ kind: 'gateway', provider: 'fly', connectionId: 'conn-42' });
    assert.equal(endpoint.baseUrl, `${SPRITES_GATEWAY_BASE}/fly/conn-42`);
    assert.equal(endpoint.headers['authorization'], undefined);
    assert.equal(endpoint.headers['content-type'], 'application/json');
  });

  it('modo token usa Bearer contra la base directa sin barra final', () => {
    const endpoint = resolveEndpoint({ kind: 'direct', baseUrl: 'https://fly.io/', token: 'secreto' });
    assert.equal(endpoint.baseUrl, 'https://fly.io');
    assert.equal(endpoint.headers['authorization'], 'Bearer secreto');
  });

  it('rechaza proveedores, ids, URLs y tokens inválidos', () => {
    assert.throws(() => resolveEndpoint({ kind: 'gateway', provider: 'a/b', connectionId: 'x' }), Http402Error);
    assert.throws(() => resolveEndpoint({ kind: 'gateway', provider: 'fly', connectionId: 'a/b' }), Http402Error);
    assert.throws(() => resolveEndpoint({ kind: 'direct', baseUrl: 'no url', token: 't' }), Http402Error);
    assert.throws(() => resolveEndpoint({ kind: 'direct', baseUrl: 'https://fly.io', token: '' }), Http402Error);
  });
});

describe('fetchTransport', () => {
  it('envía método, cabeceras y cuerpo y devuelve cabeceras normalizadas', async () => {
    const server = await startFakeServer((request) => ({
      status: 201,
      body: JSON.stringify({
        method: request.method,
        auth: request.headers['authorization'] ?? null,
        mime: request.headers['content-type'] ?? null,
        body: request.body,
      }),
      headers: { 'X-Prueba': 'uno' },
    }));
    try {
      const response = await fetchTransport()({
        method: 'POST',
        url: `${server.url}/v1/cobro`,
        headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
        body: '{"a":1}',
      });
      assert.equal(response.status, 201);
      assert.equal(response.headers['x-prueba'], 'uno');
      assert.deepEqual(JSON.parse(response.body), {
        method: 'POST',
        auth: 'Bearer t',
        mime: 'application/json',
        body: '{"a":1}',
      });
    } finally {
      await server.close();
    }
  });

  it('una caída de red se convierte en Http402Error sin filtrar secretos de la URL', async () => {
    const failing = fetchTransport((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await assert.rejects(
      failing({ method: 'GET', url: 'https://api.example.test/ruta?token=abc', headers: {} }),
      (error: unknown) => {
        if (!(error instanceof Http402Error) || error.code !== 'transport') return false;
        return !error.message.includes('abc') && !error.message.includes('token=');
      },
    );
  });

  it('getHeader busca las cabeceras sin distinguir mayúsculas', () => {
    const response = { status: 402, body: '', headers: { 'PAYMENT-REQUIRED': 'abc' } };
    assert.equal(getHeader(response, 'payment-required'), 'abc');
    assert.equal(getHeader(response, 'www-authenticate'), null);
  });
});

describe('HttpTransport inyectable', () => {
  it('acepta una función que reproduce una respuesta documentada sin red', async () => {
    const transport: HttpTransport = async () => ({ status: 429, body: '', headers: { 'Retry-After': '60' } });
    const response = await transport({ method: 'POST', url: 'https://fly.io/api/v1/mpp/credits', headers: {} });
    assert.equal(response.status, 429);
    assert.equal(getHeader(response, 'retry-after'), '60');
  });
});
