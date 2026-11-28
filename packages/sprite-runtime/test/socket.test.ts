import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SOCKET_PATH, unixSocketTransport } from '../src/socket.ts';
import { isRuntimeError } from '../src/errors.ts';
import { createRecordingRequester } from '../src/testing.ts';

describe('transporte del socket de gestión', () => {
  it('usa la ruta, el host virtual y el JSON documentados, sin Authorization', async () => {
    const fake = createRecordingRequester(() => ({ status: 201, body: '{"ok":true}' }));
    const transport = unixSocketTransport(DEFAULT_SOCKET_PATH, fake.requester);
    const response = await transport({ method: 'POST', path: '/v1/tasks', body: { name: 'agent', expire: 300 } });
    assert.deepEqual(response, { status: 201, body: '{"ok":true}' });
    assert.equal(fake.requests.length, 1);
    const raw = fake.requests[0];
    assert.equal(raw?.socketPath, '/.sprite/api.sock');
    assert.equal(raw?.method, 'POST');
    assert.equal(raw?.path, '/v1/tasks');
    assert.equal(raw?.headers['host'], 'sprite');
    assert.equal(raw?.headers['content-type'], 'application/json');
    assert.equal(raw?.headers['content-length'], String(Buffer.byteLength(raw?.body ?? '', 'utf8')));
    assert.equal(raw?.body, '{"name":"agent","expire":300}');
    assert.equal(Object.keys(raw?.headers ?? {}).some((key) => key.toLowerCase() === 'authorization'), false);
  });

  it('omite content-type en peticiones sin cuerpo', async () => {
    const fake = createRecordingRequester();
    const transport = unixSocketTransport('/.sprite/api.sock', fake.requester);
    await transport({ method: 'GET', path: 'v1/tasks' });
    assert.equal(fake.requests[0]?.path, '/v1/tasks');
    assert.equal(fake.requests[0]?.headers['content-type'], undefined);
    assert.equal(fake.requests[0]?.body, undefined);
  });

  it('convierte fallos del requester en transport_failed tipado', async () => {
    const transport = unixSocketTransport('/.sprite/api.sock', async () => {
      throw new Error('socket roto');
    });
    await assert.rejects(
      () => transport({ method: 'DELETE', path: '/v1/tasks/x' }),
      (error: unknown) => isRuntimeError(error, 'transport_failed') && !error.message.includes('socket roto'),
    );
  });
});

describe('socket Unix real', () => {
  it('responde через node:http sobre un socket temporal', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'sprite-runtime-sock-'));
    // En Windows los sockets locales son named pipes; AF_UNIX con ruta de
    // archivo no está disponible, pero \\.\pipe\ sí y exercise el mismo código.
    const socketPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\cd-sprite-runtime-${process.pid}-${Date.now()}`
        : join(dir, 'api.sock');
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ method: req.method, host: req.headers['host'], body: Buffer.concat(chunks).toString('utf8') }));
      });
    });
    let listening = false;
    await new Promise<void>((resolve) => {
      server.once('error', () => resolve());
      server.listen(socketPath, () => {
        listening = true;
        resolve();
      });
    });
    if (!listening) {
      t.skip('AF_UNIX no disponible en esta plataforma');
      await rm(dir, { recursive: true, force: true });
      return;
    }
    try {
      const transport = unixSocketTransport(socketPath);
      const response = await transport({ method: 'POST', path: '/v1/tasks', body: { name: 'agent' } });
      assert.equal(response.status, 201);
      assert.deepEqual(JSON.parse(response.body), { method: 'POST', host: 'sprite', body: '{"name":"agent"}' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
