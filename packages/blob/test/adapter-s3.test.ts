import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createS3BlobStore, objectUrl } from '../src/adapter-s3.ts';
import { isBlobError } from '../src/port.ts';
import { runBlobContract } from './contract.ts';
import { startFakeS3, type FakeS3 } from './fakes/s3-server.ts';

const BUCKET = 'chicken-test';
const REGION = 'us-east-1';
const CREDS = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};

async function fakeAndStore(): Promise<{ fake: FakeS3; store: ReturnType<typeof createS3BlobStore> }> {
  const fake = await startFakeS3({ bucket: BUCKET, credentials: CREDS, region: REGION });
  const store = createS3BlobStore({
    endpoint: fake.endpoint,
    bucket: BUCKET,
    region: REGION,
    credentials: CREDS,
    addressing: 'path',
    name: 's3-fake',
    now: () => new Date('2024-05-01T12:00:00Z'),
  });
  return { fake, store };
}

runBlobContract('S3 (servidor falso node:http, firma verificada)', async () => {
  const { fake, store } = await fakeAndStore();
  return { store, teardown: () => fake.close() };
});

describe('S3: direccionamiento', () => {
  it('path-style pone el bucket en la ruta y codifica cada segmento', () => {
    const url = objectUrl('https://s3.us-east-1.amazonaws.com', 'mi-bucket', 'carpeta a/archivo #1.txt', 'path');
    assert.equal(url.host, 's3.us-east-1.amazonaws.com');
    assert.equal(url.pathname, '/mi-bucket/carpeta%20a/archivo%20%231.txt');
  });

  it('virtual-hosted antepone el bucket al host', () => {
    const url = objectUrl('https://s3.us-east-1.amazonaws.com', 'mi-bucket', 'a/b.txt', 'virtual');
    assert.equal(url.host, 'mi-bucket.s3.us-east-1.amazonaws.com');
    assert.equal(url.pathname, '/a/b.txt');
  });

  it('endpoint de Tigris funciona con path-style', () => {
    const url = objectUrl('https://fly.storage.tigris.dev', 'bkt', 'k', 'path');
    assert.equal(url.toString(), 'https://fly.storage.tigris.dev/bkt/k');
  });
});

describe('S3: comportamiento del adapter', () => {
  it('la URL prefirmada se puede descargar con fetch y devuelve el contenido', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await store.put('firmado/doc.txt', 'contenido firmado');
      const url = await store.signUrl!('firmado/doc.txt', { expiresInSeconds: 300 });
      assert.match(url, /X-Amz-Signature=[0-9a-f]{64}/);
      const res = await fetch(url);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'contenido firmado');
    } finally {
      await fake.close();
    }
  });

  it('una URL prefirmada alterada es rechazada por el servidor', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await store.put('firmado/x.txt', 'x');
      const url = new URL(await store.signUrl!('firmado/x.txt', { expiresInSeconds: 300 }));
      url.searchParams.set('X-Amz-Expires', '600');
      const res = await fetch(url);
      assert.equal(res.status, 403);
    } finally {
      await fake.close();
    }
  });

  it('signUrl valida expiresInSeconds', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await assert.rejects(store.signUrl!('k', { expiresInSeconds: 0 }), (e: unknown) => isBlobError(e) && e.code === 'invalid');
    } finally {
      await fake.close();
    }
  });

  it('credenciales incorrectas producen auth en lugar de escribir', async () => {
    const fake = await startFakeS3({ bucket: BUCKET, credentials: CREDS, region: REGION });
    try {
      const bad = createS3BlobStore({
        endpoint: fake.endpoint,
        bucket: BUCKET,
        region: REGION,
        credentials: { ...CREDS, secretAccessKey: 'incorrecta' },
      });
      await assert.rejects(bad.put('x/y', 'z'), (e: unknown) => isBlobError(e) && e.code === 'auth' && e.status === 403);
      assert.equal(fake.objects.size, 0);
    } finally {
      await fake.close();
    }
  });

  it('copy usa CopyObject nativo: una sola petición PUT con x-amz-copy-source', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await store.put('orig/a.txt', 'abc', { contentType: 'text/plain' });
      fake.requests.length = 0;
      await store.copy('orig/a.txt', 'copia/b.txt');
      const puts = fake.requests.filter((r) => r.method === 'PUT' && r.path.includes('copia/b.txt'));
      assert.equal(puts.length, 1);
      assert.equal(fake.requests.filter((r) => r.method === 'GET' && r.path.includes('orig/a.txt')).length, 0);
      const copied = await store.get('copia/b.txt');
      assert.equal(new TextDecoder().decode(copied.body), 'abc');
      assert.equal(copied.meta.contentType, 'text/plain');
    } finally {
      await fake.close();
    }
  });

  it('copy con metadata nueva reemplaza la metadata del origen', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await store.put('rep/a', 'v', { metadata: { viejo: '1' } });
      await store.copy('rep/a', 'rep/b', { metadata: { nuevo: '2' } });
      const meta = await store.head('rep/b');
      assert.equal(meta.metadata['nuevo'], '2');
      assert.equal(meta.metadata['viejo'], undefined);
    } finally {
      await fake.close();
    }
  });

  it('delete sobre clave inexistente no envía DELETE al servidor', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      fake.requests.length = 0;
      await assert.rejects(store.delete('nada/aqui'), (e: unknown) => isBlobError(e) && e.code === 'not_found');
      assert.equal(fake.requests.filter((r) => r.method === 'DELETE').length, 0);
    } finally {
      await fake.close();
    }
  });

  it('listado con delimitador y paginación de ListObjectsV2 coincide con el contrato', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      for (let i = 0; i < 7; i++) await store.put(`pag/f${i}.txt`, String(i));
      await store.put('pag/sub/z.txt', 'z');
      const first = await store.list({ prefix: 'pag/', delimiter: '/', limit: 3 });
      assert.equal(first.objects.length + first.prefixes.length, 3);
      assert.ok(first.nextCursor !== undefined);
      const second = await store.list({ prefix: 'pag/', delimiter: '/', limit: 10, cursor: first.nextCursor });
      const all = [...first.objects.map((o) => o.key), ...second.objects.map((o) => o.key)];
      assert.equal(all.filter((k) => k.startsWith('pag/f')).length, 7);
      assert.deepEqual(second.prefixes, ['pag/sub/']);
    } finally {
      await fake.close();
    }
  });

  it('get con ifMatch viaja al servidor y devuelve precondition_failed', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      await store.put('pc/k', 'uno');
      await assert.rejects(store.get('pc/k', { ifMatch: '"no-coincide"' }), (e: unknown) => isBlobError(e) && e.code === 'precondition_failed');
    } finally {
      await fake.close();
    }
  });

  it('el ETag devuelto coincide con el que el servidor calcula', async () => {
    const { fake, store } = await fakeAndStore();
    try {
      const meta = await store.put('et/k', 'contenido');
      assert.equal(fake.objects.get('et/k')!.etag, meta.etag);
    } finally {
      await fake.close();
    }
  });
});
