import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  APIFY_API_BASE,
  SPRITES_GATEWAY_BASE,
  apiUrl,
  assertStatus,
  errorCodeForStatus,
  fetchTransport,
  isApifyError,
  resolveEndpoint,
} from '../src/index.ts';

describe('transporte y autenticación', () => {
  it('modo gateway compone la URL de Sprites sin cabecera Authorization', () => {
    const endpoint = resolveEndpoint({ kind: 'gateway', connectionId: 'conn-123' });
    assert.equal(endpoint.baseUrl, `${SPRITES_GATEWAY_BASE}/apify/conn-123`);
    assert.equal(endpoint.headers['authorization'], undefined);
    assert.equal(endpoint.mode, 'gateway');
    const url = apiUrl(endpoint, '/v2/actor-runs/run-1');
    assert.equal(url, `${SPRITES_GATEWAY_BASE}/apify/conn-123/v2/actor-runs/run-1`);
  });

  it('modo token usa api.apify.com y Bearer en cabecera', () => {
    const endpoint = resolveEndpoint({ kind: 'token', token: 'secreto' });
    assert.equal(endpoint.baseUrl, APIFY_API_BASE);
    assert.equal(endpoint.headers['authorization'], 'Bearer secreto');
    assert.equal(endpoint.mode, 'token');
    const url = apiUrl(endpoint, '/v2/store', { search: 'web crawler', limit: 10 });
    assert.ok(url.includes('search=web+crawler'));
    assert.ok(!url.includes('secreto'));
  });

  it('rechaza opciones inválidas antes de llamar a la red', () => {
    assert.throws(() => resolveEndpoint({ kind: 'gateway', connectionId: 'a/b' }), (e: unknown) => isApifyError(e, 'invalid_option'));
    assert.throws(() => resolveEndpoint({ kind: 'token', token: '' }), (e: unknown) => isApifyError(e, 'invalid_option'));
    assert.throws(() => resolveEndpoint({ kind: 'token', token: 't', baseUrl: 'ftp://x' }), (e: unknown) => isApifyError(e, 'invalid_option'));
  });

  it('apiUrl exige rutas absolutas', () => {
    const endpoint = resolveEndpoint({ kind: 'token', token: 't' });
    assert.throws(() => apiUrl(endpoint, 'v2/store'), (e: unknown) => isApifyError(e, 'invalid_option'));
  });

  it('fetchTransport convierte fallos de red en ApifyError sin filtrar la URL', async () => {
    const failing: typeof fetch = async () => {
      throw new Error('boom con secreto-en-la-url');
    };
    const transport = fetchTransport(failing);
    await assert.rejects(
      transport({ method: 'GET', url: 'https://api.apify.com/v2?token=secreto', headers: {} }),
      (error: unknown) => {
        if (!isApifyError(error, 'transport')) return false;
        assert.ok(!error.message.includes('secreto'));
        return true;
      },
    );
  });

  it('assertStatus mapea estados documentados y conserva error.type', () => {
    const body = JSON.stringify({ error: { type: 'rate-limit-exceeded', message: 'demasiadas peticiones' } });
    assert.doesNotThrow(() => assertStatus(200, '', 'ctx'));
    assert.throws(
      () => assertStatus(429, body, 'ctx'),
      (error: unknown) => isApifyError(error, 'rate_limited') && error.status === 429 && error.type === 'rate-limit-exceeded',
    );
    assert.equal(errorCodeForStatus(408), 'timeout');
    assert.equal(errorCodeForStatus(401), 'auth');
    assert.equal(errorCodeForStatus(404), 'not_found');
    assert.equal(errorCodeForStatus(400), 'invalid_input');
  });
});
