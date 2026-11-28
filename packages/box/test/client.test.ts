import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BoxError,
  BoxForbiddenWrite,
  buildMultipart,
  bytesOf,
  createBoxClient,
  fetchTransport,
  guardRequest,
  isBoxForbiddenWrite,
  joinUrl,
  textOf,
  withQuery,
} from '../src/index.ts';
import { explodingTransport } from '../src/testing.ts';
import { describeBoxContract } from './contract.ts';

describeBoxContract('token');
describeBoxContract('gateway');

describe('buildMultipart', () => {
  it('pone attributes antes que file y conserva los bytes', () => {
    const bytes = bytesOf('contenido binario');
    const multipart = buildMultipart({ name: 'a.txt', parent: { id: '0' } }, bytes, 'a.txt');
    const text = textOf(multipart.body);
    assert.ok(text.indexOf('name="attributes"') < text.indexOf('name="file"'));
    assert.match(multipart.contentType, /^multipart\/form-data; boundary=----box[0-9a-f]{24}$/);
    assert.ok(text.includes('"name":"a.txt"'));
    assert.ok(text.includes('contenido binario'));
  });
});

describe('utilidades de URL', () => {
  it('joinUrl no duplica barras y withQuery omite parámetros ausentes', () => {
    assert.equal(joinUrl('https://api.box.com/2.0', '/files/1'), 'https://api.box.com/2.0/files/1');
    assert.equal(joinUrl('https://api.box.com/2.0/', 'files/1'), 'https://api.box.com/2.0/files/1');
    const url = withQuery('https://api.box.com/2.0/search', { query: 'a b', limit: 2, offset: undefined });
    assert.equal(url, 'https://api.box.com/2.0/search?query=a+b&limit=2');
  });
});

describe('guardia aplicada a todas las peticiones', () => {
  it('BoxForbiddenWrite es reconocible por código y por tipo', () => {
    try {
      guardRequest('POST', 'https://upload.box.com/api/2.0/files/99/content');
      assert.fail('debía lanzar');
    } catch (error) {
      assert.ok(isBoxForbiddenWrite(error));
      assert.ok(error instanceof BoxForbiddenWrite);
      assert.ok(error instanceof BoxError);
    }
  });

  it('un transporte explotado confirma que la validación de opciones ocurre antes de la red', async () => {
    const client = createBoxClient({
      auth: { kind: 'gateway', connectionId: 'c' },
      transport: explodingTransport(),
    });
    await assert.rejects(client.getFileInfo('bad/id'), (error: unknown) =>
      error instanceof BoxError && error.code === 'invalid_option');
    await assert.rejects(client.search({ query: '   ' }), BoxError);
  });
});

describe('paginación por offset', () => {
  it('avanza aunque una página llegue vacía y el total indique que quedan datos', async () => {
    const client = createBoxClient({
      auth: { kind: 'gateway', connectionId: 'c' },
      transport: async () => ({
        status: 200,
        headers: {},
        body: bytesOf(JSON.stringify({ entries: [], total_count: 10, limit: 5, offset: 0 })),
      }),
    });
    const page = await client.listVersions('file-1', { limit: 5 });
    assert.equal(page.nextOffset, 5);
  });
});

describe('fechas y cancelación', () => {
  it('rechaza fechas de subida que no son RFC 3339', async () => {
    const client = createBoxClient({
      auth: { kind: 'gateway', connectionId: 'c' },
      transport: explodingTransport(),
    });
    await assert.rejects(
      client.uploadNewFile({
        name: 'a.txt',
        parentId: '0',
        bytes: bytesOf('x'),
        contentModifiedAt: '2023/06/07',
      }),
      (error: unknown) => error instanceof BoxError && error.code === 'invalid_option',
    );
  });

  it('una cancelación se reporta con código aborted, no como fallo de red', async () => {
    const cancelledFetch = (async () => {
      throw new DOMException('cancelada', 'AbortError');
    }) as unknown as typeof fetch;
    const client = createBoxClient({
      auth: { kind: 'gateway', connectionId: 'c' },
      transport: fetchTransport(cancelledFetch),
      apiBase: 'http://127.0.0.1:1/2.0',
    });
    await assert.rejects(client.listFolderPage(), (error: unknown) =>
      error instanceof BoxError && error.code === 'aborted');
  });
});
