// Suite de contrato del puerto BlobStore. Todo adapter debe pasarla completa.
// Cada test recibe un store fresco (make) y lo libera al terminar (teardown).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BlobStore } from '../src/port.ts';
import { isBlobError } from '../src/port.ts';

export interface ContractFixture {
  store: BlobStore;
  teardown(): Promise<void>;
}

export type ContractFactory = () => Promise<ContractFixture>;

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => isBlobError(error) && error.code === code);
}

export function runBlobContract(label: string, make: ContractFactory): void {
  describe(`contrato BlobStore: ${label}`, () => {
    async function withStore(run: (store: BlobStore) => Promise<void>): Promise<void> {
      const fixture = await make();
      try {
        await run(fixture.store);
      } finally {
        await fixture.teardown();
      }
    }

    it('put y get de texto devuelven los mismos bytes y metadata', () =>
      withStore(async (store) => {
        const meta = await store.put('docs/a.txt', 'hola mundo', { contentType: 'text/plain', metadata: { autor: 'ana' } });
        assert.equal(meta.key, 'docs/a.txt');
        assert.equal(meta.size, 10);
        assert.equal(meta.contentType, 'text/plain');
        assert.deepEqual({ ...meta.metadata }, { autor: 'ana' });
        const got = await store.get('docs/a.txt');
        assert.equal(text(got.body), 'hola mundo');
        assert.equal(got.meta.etag, meta.etag);
        assert.equal(got.meta.contentType, 'text/plain');
        assert.deepEqual({ ...got.meta.metadata }, { autor: 'ana' });
        assert.equal(got.range, undefined);
      }));

    it('acepta Uint8Array y lo devuelve íntegro, incluidos bytes no UTF-8', () =>
      withStore(async (store) => {
        const data = new Uint8Array([0, 255, 128, 10, 13, 0]);
        await store.put('bin/x.dat', data);
        const got = await store.get('bin/x.dat');
        assert.deepEqual([...got.body], [0, 255, 128, 10, 13, 0]);
      }));

    it('acepta ReadableStream como cuerpo y calcula el tamaño real', () =>
      withStore(async (store) => {
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode('uno-'));
            c.enqueue(new TextEncoder().encode('dos-'));
            c.enqueue(new TextEncoder().encode('tres'));
            c.close();
          },
        });
        const meta = await store.put('stream/s.txt', stream);
        assert.equal(meta.size, 'uno-dos-tres'.length);
        assert.equal(text((await store.get('stream/s.txt')).body), 'uno-dos-tres');
      }));

    it('getStream entrega el mismo contenido que get', () =>
      withStore(async (store) => {
        const payload = 'x'.repeat(150_000);
        await store.put('big/p.txt', payload);
        const { stream, meta } = await store.getStream('big/p.txt');
        const bytes = await readAll(stream);
        assert.equal(bytes.byteLength, 150_000);
        assert.equal(meta.size, 150_000);
        assert.equal(text(bytes), payload);
      }));

    it('get con rango devuelve solo los bytes pedidos', () =>
      withStore(async (store) => {
        await store.put('r/abc.txt', '0123456789');
        const got = await store.get('r/abc.txt', { range: { start: 2, end: 5 } });
        assert.equal(text(got.body), '2345');
        assert.deepEqual(got.range, { start: 2, end: 5, total: 10 });
      }));

    it('get con rango abierto llega hasta el final', () =>
      withStore(async (store) => {
        await store.put('r/open.txt', '0123456789');
        const got = await store.get('r/open.txt', { range: { start: 7 } });
        assert.equal(text(got.body), '789');
      }));

    it('get con rango que empieza fuera del objeto es invalid', () =>
      withStore(async (store) => {
        await store.put('r/short.txt', 'abc');
        await expectCode(store.get('r/short.txt', { range: { start: 5 } }), 'invalid');
      }));

    it('getStream con rango entrega solo el rango', () =>
      withStore(async (store) => {
        await store.put('r/s.txt', 'abcdefghij');
        const { stream } = await store.getStream('r/s.txt', { range: { start: 0, end: 2 } });
        assert.equal(text(await readAll(stream)), 'abc');
      }));

    it('head, stat y exists reflejan el estado del objeto', () =>
      withStore(async (store) => {
        assert.equal(await store.exists('h/none.txt'), false);
        await expectCode(store.head('h/none.txt'), 'not_found');
        await expectCode(store.stat('h/none.txt'), 'not_found');
        const meta = await store.put('h/yes.txt', 'data', { contentType: 'text/markdown' });
        assert.equal(await store.exists('h/yes.txt'), true);
        const head = await store.head('h/yes.txt');
        assert.equal(head.size, 4);
        assert.equal(head.etag, meta.etag);
        assert.equal(head.contentType, 'text/markdown');
        assert.equal((await store.stat('h/yes.txt')).size, 4);
      }));

    it('get de un objeto inexistente es not_found', () =>
      withStore(async (store) => {
        await expectCode(store.get('nope/x'), 'not_found');
        await expectCode(store.getStream('nope/x'), 'not_found');
      }));

    it('delete borra el objeto y un segundo delete es not_found', () =>
      withStore(async (store) => {
        await store.put('d/gone.txt', 'x');
        await store.delete('d/gone.txt');
        assert.equal(await store.exists('d/gone.txt'), false);
        await expectCode(store.delete('d/gone.txt'), 'not_found');
      }));

    it('put sobre una clave existente reemplaza contenido y metadata', () =>
      withStore(async (store) => {
        await store.put('o/k', 'antes', { metadata: { v: '1' } });
        const after = await store.put('o/k', 'despues', { metadata: { v: '2' } });
        const got = await store.get('o/k');
        assert.equal(text(got.body), 'despues');
        assert.equal(got.meta.etag, after.etag);
        assert.equal(got.meta.metadata['v'], '2');
      }));

    it('el ETag cambia con el contenido y es estable con el mismo contenido', () =>
      withStore(async (store) => {
        const a = await store.put('e/1', 'igual');
        const b = await store.put('e/2', 'igual');
        const c = await store.put('e/1', 'distinto');
        assert.equal(a.etag, b.etag);
        assert.notEqual(a.etag, c.etag);
        assert.match(a.etag, /^"[^"]+"$/);
      }));

    it('ifMatch con el ETag actual permite escribir', () =>
      withStore(async (store) => {
        const v1 = await store.put('c/k', 'v1');
        const v2 = await store.put('c/k', 'v2', { ifMatch: v1.etag });
        assert.equal(text((await store.get('c/k')).body), 'v2');
        assert.notEqual(v2.etag, v1.etag);
      }));

    it('ifMatch con un ETag obsoleto es precondition_failed y no escribe', () =>
      withStore(async (store) => {
        const v1 = await store.put('c/stale', 'v1');
        await store.put('c/stale', 'v2');
        await expectCode(store.put('c/stale', 'v3', { ifMatch: v1.etag }), 'precondition_failed');
        assert.equal(text((await store.get('c/stale')).body), 'v2');
      }));

    it('ifMatch sobre un objeto inexistente es precondition_failed', () =>
      withStore(async (store) => {
        await expectCode(store.put('c/none', 'x', { ifMatch: '"abc"' }), 'precondition_failed');
      }));

    it('ifNoneMatch "*" crea solo si no existe', () =>
      withStore(async (store) => {
        await store.put('n/k', 'primero', { ifNoneMatch: '*' });
        await expectCode(store.put('n/k', 'segundo', { ifNoneMatch: '*' }), 'precondition_failed');
        assert.equal(text((await store.get('n/k')).body), 'primero');
      }));

    it('ifNoneMatch con el ETag actual rechaza la escritura', () =>
      withStore(async (store) => {
        const meta = await store.put('n/e', 'x');
        await expectCode(store.put('n/e', 'y', { ifNoneMatch: meta.etag }), 'precondition_failed');
        const other = await store.put('n/e', 'y', { ifNoneMatch: '"otro"' });
        assert.equal(text((await store.get('n/e')).body), 'y');
        assert.notEqual(other.etag, meta.etag);
      }));

    it('get con ifNoneMatch igual al ETag es precondition_failed', () =>
      withStore(async (store) => {
        const meta = await store.put('g/k', 'x');
        await expectCode(store.get('g/k', { ifNoneMatch: meta.etag }), 'precondition_failed');
        const ok = await store.get('g/k', { ifMatch: meta.etag });
        assert.equal(text(ok.body), 'x');
      }));

    it('delete con ifMatch obsoleto no borra', () =>
      withStore(async (store) => {
        const meta = await store.put('dm/k', 'x');
        await store.put('dm/k', 'y');
        await expectCode(store.delete('dm/k', { ifMatch: meta.etag }), 'precondition_failed');
        assert.equal(await store.exists('dm/k'), true);
      }));

    it('list por prefijo devuelve solo las claves con ese prefijo, ordenadas', () =>
      withStore(async (store) => {
        for (const k of ['p/b', 'p/a', 'q/x', 'p/sub/c']) await store.put(k, k);
        const page = await store.list({ prefix: 'p/' });
        assert.deepEqual(page.objects.map((o) => o.key), ['p/a', 'p/b', 'p/sub/c']);
        assert.deepEqual(page.prefixes, []);
        assert.equal(page.nextCursor, undefined);
      }));

    it('list con delimitador agrupa carpetas virtuales', () =>
      withStore(async (store) => {
        for (const k of ['root.txt', 'dir/a.txt', 'dir/b.txt', 'dir/deep/c.txt']) await store.put(k, k);
        const top = await store.list({ delimiter: '/' });
        assert.deepEqual(top.objects.map((o) => o.key), ['root.txt']);
        assert.deepEqual(top.prefixes, ['dir/']);
        const inner = await store.list({ prefix: 'dir/', delimiter: '/' });
        assert.deepEqual(inner.objects.map((o) => o.key), ['dir/a.txt', 'dir/b.txt']);
        assert.deepEqual(inner.prefixes, ['dir/deep/']);
      }));

    it('list pagina con cursor sin perder ni repetir elementos', () =>
      withStore(async (store) => {
        const keys = ['pg/1', 'pg/2', 'pg/3', 'pg/4', 'pg/5'];
        for (const k of keys) await store.put(k, k);
        const seen: string[] = [];
        let cursor: string | undefined;
        let pages = 0;
        do {
          const page = await store.list({ prefix: 'pg/', limit: 2, ...(cursor ? { cursor } : {}) });
          seen.push(...page.objects.map((o) => o.key));
          cursor = page.nextCursor;
          pages++;
        } while (cursor !== undefined);
        assert.deepEqual(seen, keys);
        assert.equal(pages, 3);
      }));

    it('list con límite inválido es invalid', () =>
      withStore(async (store) => {
        await expectCode(store.list({ limit: 0 }), 'invalid');
        await expectCode(store.list({ limit: 1.5 }), 'invalid');
      }));

    it('list sin objetos devuelve página vacía', () =>
      withStore(async (store) => {
        const page = await store.list({ prefix: 'vacio/' });
        assert.deepEqual(page.objects, []);
        assert.deepEqual(page.prefixes, []);
      }));

    it('copy duplica contenido y metadata en otra clave', () =>
      withStore(async (store) => {
        await store.put('src/a.txt', 'contenido', { contentType: 'text/plain', metadata: { k: 'v' } });
        const copied = await store.copy('src/a.txt', 'dst/b.txt');
        assert.equal(copied.key, 'dst/b.txt');
        const got = await store.get('dst/b.txt');
        assert.equal(text(got.body), 'contenido');
        assert.equal(got.meta.contentType, 'text/plain');
        assert.equal(got.meta.metadata['k'], 'v');
        assert.equal(await store.exists('src/a.txt'), true);
      }));

    it('copy de origen inexistente es not_found', () =>
      withStore(async (store) => {
        await expectCode(store.copy('no/existe', 'dst/x'), 'not_found');
      }));

    it('copy respeta ifNoneMatch "*" en el destino', () =>
      withStore(async (store) => {
        await store.put('cp/src', 'a');
        await store.put('cp/dst', 'b');
        await expectCode(store.copy('cp/src', 'cp/dst', { ifNoneMatch: '*' }), 'precondition_failed');
        assert.equal(text((await store.get('cp/dst')).body), 'b');
      }));

    it('claves inválidas son invalid en todas las operaciones', () =>
      withStore(async (store) => {
        for (const bad of ['', '/abs', 'a/../b', 'a/./b', 'x\0y']) {
          await expectCode(store.put(bad, 'x'), 'invalid');
          await expectCode(store.get(bad), 'invalid');
        }
        await expectCode(store.put('a'.repeat(1025), 'x'), 'invalid');
      }));

    it('claves con espacios, unicode y subcarpetas se guardan y listan intactas', () =>
      withStore(async (store) => {
        const key = 'carpeta con espacios/niño ñ/archivo #1.txt';
        await store.put(key, 'ok');
        assert.equal(text((await store.get(key)).body), 'ok');
        const page = await store.list({ prefix: 'carpeta con espacios/' });
        assert.deepEqual(page.objects.map((o) => o.key), [key]);
      }));

    it('metadata de usuario admite varias claves y valores con espacios', () =>
      withStore(async (store) => {
        await store.put('meta/m', 'x', { metadata: { 'nombre-largo': 'valor con espacios', otro: 'z' } });
        const got = await store.head('meta/m');
        assert.equal(got.metadata['nombre-largo'], 'valor con espacios');
        assert.equal(got.metadata['otro'], 'z');
      }));
  });
}
