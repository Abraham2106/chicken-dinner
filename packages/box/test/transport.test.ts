import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  BOX_API_BASE,
  BOX_UPLOAD_BASE,
  BoxError,
  SPRITES_GATEWAY_BASE,
  fetchTransport,
  resolveBases,
  textOf,
  type HttpRequest,
} from '../src/index.ts';

describe('resolveBases', () => {
  it('gateway: rutas de Sprites para API y upload, sin Authorization', () => {
    const bases = resolveBases({ kind: 'gateway', connectionId: 'conn-42' });
    assert.equal(bases.apiBase, `${SPRITES_GATEWAY_BASE}/conn-42/2.0`);
    assert.equal(bases.uploadBase, `${SPRITES_GATEWAY_BASE}/conn-42/api/2.0`);
    assert.equal(bases.headers['authorization'], undefined);
  });

  it('token: bases directas de Box con Bearer, solo para uso local', () => {
    const bases = resolveBases({ kind: 'token', accessToken: 'token-local' });
    assert.equal(bases.apiBase, BOX_API_BASE);
    assert.equal(bases.uploadBase, BOX_UPLOAD_BASE);
    assert.equal(bases.headers['authorization'], 'Bearer token-local');
  });

  it('permite sustituir bases para servidores falsos sin cambiar el modo de auth', () => {
    const gateway = resolveBases(
      { kind: 'gateway', connectionId: 'c' },
      { apiBase: 'http://127.0.0.1:1/2.0', uploadBase: 'http://127.0.0.1:1/api/2.0' },
    );
    assert.equal(gateway.apiBase, 'http://127.0.0.1:1/2.0');
    assert.equal(gateway.headers['authorization'], undefined);
    const token = resolveBases({ kind: 'token', accessToken: 't' }, { apiBase: 'http://127.0.0.1:1/2.0' });
    assert.equal(token.headers['authorization'], 'Bearer t');
  });

  it('rechaza connectionId inválido y token vacío', () => {
    assert.throws(() => resolveBases({ kind: 'gateway', connectionId: 'a/b' }), BoxError);
    assert.throws(() => resolveBases({ kind: 'token', accessToken: '' }), BoxError);
  });
});

describe('fetchTransport', () => {
  it('envía método, cabeceras y cuerpo binario; devuelve estado y cabeceras en minúscula', async () => {
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        res.writeHead(201, { 'content-type': 'application/json', 'x-prueba': 'ok' });
        res.end(JSON.stringify({
          method: req.method,
          auth: req.headers['authorization'] ?? null,
          contentType: req.headers['content-type'] ?? null,
          body: body.toString('utf8'),
        }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    try {
      const request: HttpRequest = {
        method: 'POST',
        url: `http://127.0.0.1:${port}/api/2.0/files/content`,
        headers: { authorization: 'Bearer local', 'content-type': 'multipart/form-data; boundary=x' },
        body: new TextEncoder().encode('attributes-then-file'),
      };
      const response = await fetchTransport()(request);
      assert.equal(response.status, 201);
      assert.equal(response.headers['x-prueba'], 'ok');
      assert.deepEqual(JSON.parse(textOf(response.body)), {
        method: 'POST',
        auth: 'Bearer local',
        contentType: 'multipart/form-data; boundary=x',
        body: 'attributes-then-file',
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('un fallo de red se convierte en BoxError transport sin filtrar la URL', async () => {
    const failing = fetchTransport((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await assert.rejects(
      failing({ method: 'GET', url: 'https://api.box.com/2.0/files/1?token=secret', headers: {} }),
      (error: unknown) => error instanceof BoxError
        && error.code === 'transport'
        && !error.message.includes('secret'),
    );
  });
});
