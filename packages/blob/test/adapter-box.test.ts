import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBoxBlobStore, buildMultipart, type BoxAuth } from '../src/adapter-box.ts';
import { isBlobError } from '../src/port.ts';
import { runBlobContract } from './contract.ts';
import { parseMultipart, startFakeBox, type FakeBox } from './fakes/box-server.ts';

const TOKEN = 'tok-de-prueba-no-real';

function storeFor(fake: FakeBox, auth: BoxAuth) {
  return createBoxBlobStore({
    auth,
    apiBase: `${fake.base}/2.0`,
    uploadBase: `${fake.base}/api/2.0`,
    name: 'box-fake',
    now: () => new Date('2024-05-01T12:00:00Z'),
  });
}

runBlobContract('Box (token directo, servidor falso)', async () => {
  const fake = await startFakeBox({ bearerToken: TOKEN });
  return { store: storeFor(fake, { kind: 'token', accessToken: TOKEN }), teardown: () => fake.close() };
});

runBlobContract('Box (gateway de connectors de Sprites, sin Authorization)', async () => {
  const fake = await startFakeBox({ basePath: '/v1/gateway/box/conn-123' });
  return {
    store: storeFor(fake, { kind: 'gateway', connectionId: 'conn-123' }),
    teardown: () => fake.close(),
  };
});

describe('Box: multipart', () => {
  it('buildMultipart y parseMultipart hacen round trip con bytes binarios', () => {
    const bytes = new Uint8Array([0, 13, 10, 45, 45, 255, 1]);
    const { body, contentType } = buildMultipart({ name: 'a.bin', parent: { id: '0' } }, bytes);
    const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
    const parts = parseMultipart(Buffer.from(body), boundary);
    assert.equal(parts.length, 2);
    assert.equal(parts[0]!.name, 'attributes');
    assert.deepEqual(JSON.parse(parts[0]!.body.toString('utf8')), { name: 'a.bin', parent: { id: '0' } });
    assert.equal(parts[1]!.name, 'file');
    assert.deepEqual([...parts[1]!.body], [...bytes]);
  });

  it('el boundary cambia entre cuerpos', () => {
    const a = buildMultipart({}, new Uint8Array());
    const b = buildMultipart({}, new Uint8Array());
    assert.notEqual(a.contentType, b.contentType);
  });
});

describe('Box: autenticación y transporte', () => {
  it('en modo token cada petición lleva Bearer y el token nunca va en la URL', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('auth/x.txt', 'x');
      assert.ok(fake.requests.length > 0);
      for (const r of fake.requests) {
        assert.equal(r.authorization, `Bearer ${TOKEN}`);
      }
      assert.ok(fake.requests.every((r) => !r.path.includes(TOKEN)));
    } finally {
      await fake.close();
    }
  });

  it('un token incorrecto produce auth', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: 'otro' });
      await assert.rejects(store.put('a/b', 'x'), (e: unknown) => isBlobError(e) && e.code === 'auth' && e.status === 401);
    } finally {
      await fake.close();
    }
  });

  it('en modo gateway ninguna petición lleva Authorization', async () => {
    const fake = await startFakeBox({ basePath: '/v1/gateway/box/c1' });
    try {
      const store = storeFor(fake, { kind: 'gateway', connectionId: 'c1' });
      await store.put('gw/x.txt', 'x');
      await store.get('gw/x.txt');
      assert.ok(fake.requests.length > 0);
      assert.ok(fake.requests.every((r) => r.authorization === undefined));
      assert.ok(fake.requests.every((r) => r.path.startsWith('/v1/gateway/box/c1/')));
    } finally {
      await fake.close();
    }
  });
});

describe('Box: mapeo a carpetas y archivos', () => {
  it('put con ruta anidada crea las carpetas intermedias en Box', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('uno/dos/tres.txt', 'deep');
      const folders = [...fake.nodes.values()].filter((n) => n.type === 'folder').map((n) => n.name).sort();
      assert.deepEqual(folders, ['All Files', 'dos', 'uno']);
      const file = [...fake.nodes.values()].find((n) => n.type === 'file' && n.name === 'tres.txt');
      assert.ok(file);
    } finally {
      await fake.close();
    }
  });

  it('reescribir una clave crea una nueva versión del mismo archivo de Box', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('ver/k.txt', 'uno');
      const firstId = [...fake.nodes.values()].find((n) => n.name === 'k.txt')!.id;
      await store.put('ver/k.txt', 'dos');
      const files = [...fake.nodes.values()].filter((n) => n.name === 'k.txt');
      assert.equal(files.length, 1);
      assert.equal(files[0]!.id, firstId);
      assert.equal(new TextDecoder().decode(files[0]!.bytes), 'dos');
    } finally {
      await fake.close();
    }
  });

  it('contentType y metadata viajan como propiedades globales del archivo', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('props/p.md', 'x', { contentType: 'text/markdown', metadata: { revisado: 'si' } });
      const file = [...fake.nodes.values()].find((n) => n.name === 'p.md')!;
      assert.equal(file.props?.['contentType'], 'text/markdown');
      assert.equal(file.props?.['revisado'], 'si');
      const got = await store.head('props/p.md');
      assert.equal(got.contentType, 'text/markdown');
      assert.equal(got.metadata['revisado'], 'si');
    } finally {
      await fake.close();
    }
  });

  it('reescribir con metadata distinta elimina las claves que ya no existen', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('rm/k', 'a', { metadata: { viejo: '1', comun: 'x' } });
      await store.put('rm/k', 'b', { metadata: { comun: 'y' } });
      const got = await store.head('rm/k');
      assert.equal(got.metadata['viejo'], undefined);
      assert.equal(got.metadata['comun'], 'y');
    } finally {
      await fake.close();
    }
  });

  it('list de carpeta usa ETag entre comillas y tamaño real', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      const meta = await store.put('ls/item.bin', new Uint8Array([1, 2, 3]));
      const page = await store.list({ prefix: 'ls/' });
      assert.equal(page.objects[0]!.size, 3);
      assert.equal(page.objects[0]!.etag, meta.etag);
    } finally {
      await fake.close();
    }
  });

  it('borrar un archivo lo quita de Box y devuelve not_found la segunda vez', async () => {
    const fake = await startFakeBox({ bearerToken: TOKEN });
    try {
      const store = storeFor(fake, { kind: 'token', accessToken: TOKEN });
      await store.put('bo/x', 'x');
      await store.delete('bo/x');
      assert.equal([...fake.nodes.values()].filter((n) => n.name === 'x').length, 0);
      await assert.rejects(store.delete('bo/x'), (e: unknown) => isBlobError(e) && e.code === 'not_found');
    } finally {
      await fake.close();
    }
  });
});
