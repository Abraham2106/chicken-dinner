import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { KvError } from '../src/errors.ts';
import { SPRITES_GATEWAY_BASE, fetchTransport, resolveEndpoint, type HttpRequest } from '../src/transport.ts';

describe('resolveEndpoint', () => {
  it('modo gateway: URL de Sprites sin cabecera Authorization', () => {
    const endpoint = resolveEndpoint('turso', { kind: 'gateway', connectionId: 'conn-42' });
    assert.equal(endpoint.baseUrl, `${SPRITES_GATEWAY_BASE}/turso/conn-42`);
    assert.equal(endpoint.headers['authorization'], undefined);
  });

  it('modo token: Bearer contra la URL base directa, sin barra final', () => {
    const endpoint = resolveEndpoint('upstash', {
      kind: 'token',
      baseUrl: 'https://example-db.upstash.io/',
      token: 'secret-token',
    });
    assert.equal(endpoint.baseUrl, 'https://example-db.upstash.io');
    assert.equal(endpoint.headers['authorization'], 'Bearer secret-token');
  });

  it('rechaza proveedores, ids y URLs inválidos', () => {
    assert.throws(() => resolveEndpoint('bad/provider', { kind: 'gateway', connectionId: 'x' }), KvError);
    assert.throws(() => resolveEndpoint('turso', { kind: 'gateway', connectionId: 'a/b' }), KvError);
    assert.throws(() => resolveEndpoint('turso', { kind: 'token', baseUrl: 'no url', token: 't' }), KvError);
    assert.throws(() => resolveEndpoint('turso', { kind: 'token', baseUrl: 'https://x.io', token: '' }), KvError);
  });
});

describe('fetchTransport', () => {
  it('envía método, cabeceras y cuerpo, y devuelve estado y texto', async () => {
    const server: Server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ method: req.method, auth: req.headers['authorization'] ?? null, body }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    try {
      const transport = fetchTransport();
      const request: HttpRequest = {
        method: 'POST',
        url: `http://127.0.0.1:${port}/v2/pipeline`,
        headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
        body: '{"requests":[]}',
      };
      const response = await transport(request);
      assert.equal(response.status, 201);
      assert.deepEqual(JSON.parse(response.body), {
        method: 'POST',
        auth: 'Bearer t',
        body: '{"requests":[]}',
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('una caída de red se convierte en KvError transport sin exponer la URL completa', async () => {
    const failing = fetchTransport((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await assert.rejects(
      failing({ method: 'GET', url: 'https://api.example.test/secret/path?token=abc', headers: {} }),
      (error: unknown) => {
        if (!(error instanceof KvError) || error.code !== 'transport') return false;
        return !error.message.includes('secret') && !error.message.includes('abc');
      },
    );
  });
});
