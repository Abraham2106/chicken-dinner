import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeBlobStore } from '../src/testing.ts';
import { runBlobContract } from './contract.ts';

runBlobContract('memoria (fake)', async () => ({
  store: createFakeBlobStore(),
  teardown: async () => undefined,
}));

describe('fake en memoria: comportamiento propio', () => {
  it('lastModified usa el reloj inyectado', async () => {
    let t = new Date('2024-01-01T00:00:00Z');
    const store = createFakeBlobStore({ now: () => t });
    const meta = await store.put('t/a', 'x');
    assert.equal(meta.lastModified.toISOString(), '2024-01-01T00:00:00.000Z');
    t = new Date('2025-06-01T00:00:00Z');
    assert.equal((await store.put('t/a', 'y')).lastModified.toISOString(), '2025-06-01T00:00:00.000Z');
  });

  it('el contenido guardado no cambia si se muta el buffer de entrada', async () => {
    const store = createFakeBlobStore();
    const input = new Uint8Array([1, 2, 3]);
    await store.put('m/buf', input);
    input[0] = 9;
    assert.deepEqual([...(await store.get('m/buf')).body], [1, 2, 3]);
  });

  it('la metadata devuelta es inmutable', async () => {
    const store = createFakeBlobStore();
    await store.put('m/frozen', 'x', { metadata: { a: '1' } });
    const meta = await store.head('m/frozen');
    assert.throws(() => {
      (meta.metadata as Record<string, string>)['a'] = '2';
    }, TypeError);
  });

  it('size refleja el número de objetos almacenados', async () => {
    const store = createFakeBlobStore();
    assert.equal(store.size, 0);
    await store.put('s/1', 'a');
    await store.put('s/2', 'b');
    assert.equal(store.size, 2);
    await store.delete('s/1');
    assert.equal(store.size, 1);
  });

  it('signUrl no está disponible en el fake', () => {
    const store = createFakeBlobStore();
    assert.equal(store.signUrl, undefined);
  });

  it('name identifica el adapter', () => {
    assert.equal(createFakeBlobStore().name, 'fake');
    assert.equal(createFakeBlobStore({ name: 'otro' }).name, 'otro');
  });
});
