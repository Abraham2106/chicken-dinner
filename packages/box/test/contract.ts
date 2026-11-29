// Suite de contrato compartida por los dos modos de autenticación.
// Se ejecuta desde client.test.ts contra un servidor falso de node:http.

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  BoxError,
  BoxHttpError,
  bytesOf,
  createBoxClient,
  guardRequest,
  textOf,
  type BoxAuth,
  type BoxClient,
} from '../src/index.ts';
import { createFakeBoxServer, createTestClient, malformedErrorTransport, type FakeBoxServer } from '../src/testing.ts';

export function describeBoxContract(mode: 'token' | 'gateway'): void {
  describe(`contrato del cliente Box (${mode})`, () => {
    const auth: BoxAuth = mode === 'token'
      ? { kind: 'token', accessToken: 'token-local-de-prueba' }
      : { kind: 'gateway', connectionId: 'conn-42' };
    let server!: FakeBoxServer;
    let client!: BoxClient;

    beforeEach(async () => {
      server = await createFakeBoxServer();
      client = createTestClient(server, auth);
    });

    afterEach(async () => {
      // Cada petición que llegó al servidor debe pasar la guardia: ninguna fue DELETE
      // ni una sobrescritura de /files/{id}/content.
      for (const request of server.state.requests) {
        assert.doesNotThrow(() => guardRequest(request.method, new URL(request.path, server.baseUrl).href));
      }
      await server.close();
    });

    it('lista una carpeta de forma paginada con sha1 en los archivos', async () => {
      const first = await client.listFolderPage({ folderId: '0', limit: 2 });
      assert.equal(first.entries.length, 2);
      assert.equal(first.nextMarker, '2');
      assert.equal(first.totalCount, 3);

      const second = await client.listFolderPage({ folderId: '0', limit: 2, marker: first.nextMarker ?? undefined });
      assert.equal(second.entries.length, 1);
      assert.equal(second.nextMarker, null);

      const all = [...first.entries, ...second.entries];
      assert.deepEqual(all.map((item) => item.name).sort(), ['docs', 'fly.io', 'readme.txt']);
      const readme = all.find((item) => item.id === 'file-root');
      assert.equal(readme?.type, 'file');
      assert.equal(readme?.sha1, '1111111111111111111111111111111111111111');
      assert.equal(readme?.size, 12);
      assert.equal(readme?.path, 'readme.txt');
      assert.ok(server.state.requests.every((request) =>
        mode === 'gateway' ? !request.hasAuthorization : request.hasAuthorization));
    });

    it('recorre el árbol de forma recursiva y construye rutas', async () => {
      const collected = [];
      for await (const item of client.walkFolder({ pageSize: 2 })) collected.push(item);
      const paths = collected.map((item) => item.path).sort();
      assert.deepEqual(paths, [
        'docs',
        'docs/2023',
        'docs/2023/old.txt',
        'docs/notes.txt',
        'fly.io',
        'readme.txt',
      ]);
      assert.equal(collected.find((item) => item.path === 'docs/notes.txt')?.sha1,
        '2222222222222222222222222222222222222222');
    });

    it('respeta maxDepth e includeFolders en el recorrido', async () => {
      const shallow = [];
      for await (const item of client.walkFolder({ maxDepth: 1, pageSize: 1 })) shallow.push(item);
      assert.deepEqual(shallow.map((item) => item.path).sort(), ['docs', 'fly.io', 'readme.txt']);

      const filesOnly = [];
      for await (const item of client.walkFolder({ maxDepth: 1, includeFolders: false })) filesOnly.push(item);
      assert.deepEqual(filesOnly.map((item) => item.path).sort(), ['fly.io', 'readme.txt']);
    });

    it('devuelve información de archivo con sha1 y fechas de contenido', async () => {
      const info = await client.getFileInfo('file-1');
      assert.equal(info.id, 'file-1');
      assert.equal(info.name, 'notes.txt');
      assert.equal(info.sha1, '2222222222222222222222222222222222222222');
      assert.equal(info.size, 13);
      assert.equal(info.parentId, 'f1');
      assert.equal(info.versionNumber, 1);
      assert.equal(info.contentCreatedAt?.toISOString(), '2020-01-02T03:04:05.000Z');
    });

    it('descarga bytes del archivo', async () => {
      const download = await client.downloadFile('file-1');
      assert.equal(textOf(download.bytes), 'notes content');
      assert.equal(download.contentType, 'application/octet-stream');
      assert.equal(download.fileId, 'file-1');
    });

    it('lista versiones con su sha1 y paginación por offset', async () => {
      const page = await client.listVersions('file-1');
      assert.equal(page.entries.length, 2);
      assert.equal(page.entries[0]?.id, 'v2');
      assert.equal(page.entries[0]?.versionNumber, '2');
      assert.equal(page.entries[0]?.sha1, '4444444444444444444444444444444444444444');
      assert.equal(page.nextOffset, null);

      const first = await client.listVersions('file-1', { limit: 1 });
      assert.equal(first.nextOffset, 1);
      const second = await client.listVersions('file-1', { limit: 1, offset: first.nextOffset ?? undefined });
      assert.equal(second.entries[0]?.id, 'v1');
    });

    it('lee metadatos y distingue ausencia documentada de error de API', async () => {
      const instances = await client.listMetadata('file-1');
      assert.equal(instances.length, 1);
      assert.equal(instances[0]?.scope, 'global');
      assert.equal(instances[0]?.templateKey, 'properties');
      assert.equal(instances[0]?.values['title'], 'Notas');

      const one = await client.getMetadata('file-1', 'global', 'properties');
      assert.equal(one?.values['year'], '2023');
      assert.equal(await client.getMetadata('file-1', 'enterprise', 'missing'), null);

      server.state.error = { pathIncludes: '/metadata', status: 401, code: 'unauthorized', message: 'sin acceso' };
      await assert.rejects(client.listMetadata('file-1'), (error: unknown) =>
        error instanceof BoxHttpError && error.status === 401 && error.apiCode === 'unauthorized');
      server.state.error = null;
    });

    it('busca por nombre dentro de un árbol de carpetas', async () => {
      const result = await client.search({
        query: 'notes',
        ancestorFolderIds: ['f1'],
        type: 'file',
        contentTypes: ['name'],
      });
      assert.equal(result.entries.length, 1);
      assert.equal(result.entries[0]?.path, 'docs/notes.txt');
      assert.equal(result.totalCount, 1);

      const empty = await client.search({ query: 'no-existe' });
      assert.deepEqual(empty.entries, []);
    });

    it('sube un archivo NUEVO y fechado con attributes antes que file', async () => {
      const bytes = bytesOf('contenido nuevo');
      const created = new Date('2019-05-06T07:08:09Z');
      const uploaded = await client.uploadNewFile({
        name: 'nuevo.txt',
        parentId: 'f1',
        bytes,
        contentCreatedAt: created,
        contentModifiedAt: '2018-01-01T00:00:00Z',
      });
      assert.equal(uploaded.name, 'nuevo.txt');
      assert.equal(uploaded.size, bytes.byteLength);
      assert.equal(uploaded.sha1, createHash('sha1').update(bytes).digest('hex'));
      assert.equal(uploaded.contentCreatedAt?.toISOString(), '2019-05-06T07:08:09.000Z');

      const upload = server.state.uploads[0];
      assert.ok(upload !== undefined);
      assert.deepEqual(upload.partNames, ['attributes', 'file']);
      assert.equal(upload.attributes['name'], 'nuevo.txt');
      assert.deepEqual(upload.attributes['parent'], { id: 'f1' });
      assert.equal(upload.attributes['content_created_at'], '2019-05-06T07:08:09.000Z');
      assert.equal(upload.attributes['content_modified_at'], '2018-01-01T00:00:00.000Z');
      assert.equal(textOf(upload.bytes), 'contenido nuevo');
      // El conector Box del gateway sube por /upload (comprobado en vivo el 28 nov 2026).
      assert.match(upload.path, mode === 'gateway' ? /\/gateway\/box\/conn-42\/upload\/files\/content$/ : /\/api\/2\.0\/files\/content$/);
    });

    it('nunca convierte un error de la API en ausencia de datos', async () => {
      server.state.error = {
        pathIncludes: '/folders/0/items',
        status: 500,
        code: 'internal_server_error',
        message: 'fallo del servidor',
      };
      await assert.rejects(client.listFolderPage({ folderId: '0' }), (error: unknown) =>
        error instanceof BoxHttpError && error.status === 500 && error.apiCode === 'internal_server_error');
      server.state.error = null;

      await assert.rejects(
        client.uploadNewFile({ name: 'readme.txt', parentId: '0', bytes: bytesOf('x') }),
        (error: unknown) => error instanceof BoxHttpError
          && error.status === 409
          && error.apiCode === 'item_name_in_use',
      );
    });

    it('nunca convierte una respuesta HTTP sin JSON en una lista vacía', async () => {
      const broken = createBoxClient({
        auth: { kind: 'gateway', connectionId: 'conn-42' },
        transport: malformedErrorTransport(500),
        apiBase: 'http://127.0.0.1:1/2.0',
      });
      await assert.rejects(broken.listFolderPage({ folderId: '0' }), (error: unknown) =>
        error instanceof BoxHttpError && error.status === 500 && error.apiCode === null);
    });

    it('rechaza opciones inválidas antes de contacting con la API', async () => {
      await assert.rejects(client.listFolderPage({ limit: 0 }), (error: unknown) =>
        error instanceof BoxError && error.code === 'invalid_option');
      await assert.rejects(client.listVersions('file-1', { offset: -1 }), BoxError);
      await assert.rejects(client.search({ query: '' }), BoxError);
      await assert.rejects(
        client.uploadNewFile({ name: '../mal.txt', parentId: 'f1', bytes: bytesOf('x') }),
        BoxError,
      );
    });
  });
}
