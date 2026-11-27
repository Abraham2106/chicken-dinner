import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryKv, MemoryDriver } from '../src/testing.ts';
import { runContract } from './contract.ts';

runContract('memoria', async () => {
  const kv = createMemoryKv({ start: 1_000 });
  return {
    store: kv.store,
    advance: (ms: number) => kv.clock.advance(ms),
    cleanup: () => kv.store.close(),
  };
});

describe('adapter de memoria (específico)', () => {
  it('descarta las entradas expiradas solo al leerlas, sin barrido', async () => {
    const kv = createMemoryKv({ start: 0 });
    await kv.store.set(['a'], 1, { expireIn: 1 });
    kv.clock.advance(10);
    assert.equal(await kv.store.get(['a']), null);
    assert.equal(kv.driver.size, 1, 'la fila expirada sigue almacenada hasta sobrescribirse');
  });

  it('el reloj manual avanza solo por orden explícito', () => {
    const kv = createMemoryKv({ start: 500 });
    assert.equal(kv.clock.now(), 500);
    kv.clock.advance(20);
    assert.equal(kv.clock.now(), 520);
    kv.clock.set(7);
    assert.equal(kv.clock.now(), 7);
  });

  it('expone el nombre del driver y sus capacidades', () => {
    const kv = createMemoryKv();
    assert.equal(kv.store.driver, 'memory');
    assert.equal(new MemoryDriver().features.reverse, true);
  });
});
