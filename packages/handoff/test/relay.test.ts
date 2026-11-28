// "Relevo": cada agente heredero apunta a su predecesor; la cadena se lee
// desde la raíz y cualquier fallo se propaga como error tipado.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHandoff, isHandoffError, nextHandoff, nodeFsStore, readChain } from '../src/index.ts';
import { createManualClock, createMemoryHandoffStore, fixtureHandoff } from '../src/testing.ts';

function draft(id: string) {
  return fixtureHandoff({ id, parent: null });
}

describe('relevo entre agentes', () => {
  it('createHandoff y nextHandoff encadenan al predecesor', () => {
    const clock = createManualClock('2026-11-27T12:00:00.000Z');
    const root = draft('relay-root');
    const child = nextHandoff(
      root,
      {
        identity: { name: 'Agente B', role: 'revisor' },
        objective: 'Revisar el relevo',
        status: { phase: 'en curso', summary: 'sin trabajo previo' },
      },
      { id: 'relay-child', now: clock.now },
    );
    assert.equal(root.parent, null);
    assert.equal(child.parent, 'relay-root');
    assert.equal(child.id, 'relay-child');
    assert.equal(child.createdAt, '2026-11-27T12:00:00.000Z');
    assert.equal(child.schema, root.schema);
  });

  it('nextHandoff respeta un parent explícito', () => {
    const root = draft('relay-root');
    const child = nextHandoff(root, fixtureHandoff({ id: 'relay-other', parent: 'otro-root' }), {
      id: 'relay-other',
    });
    assert.equal(child.parent, 'otro-root');
  });

  it('la cadena se devuelve desde la raíz hasta el relevo pedido', async () => {
    const store = createMemoryHandoffStore();
    const root = draft('relay-root');
    const child = fixtureHandoff({ id: 'relay-child', parent: 'relay-root' });
    const grandchild = fixtureHandoff({ id: 'relay-last', parent: 'relay-child' });
    await store.write(grandchild);
    await store.write(child);
    await store.write(root);
    assert.deepEqual(await readChain(store, 'relay-child'), [root, child]);
    assert.deepEqual(await readChain(store, 'relay-last'), [root, child, grandchild]);
    assert.deepEqual(await readChain(store, 'relay-root'), [root]);
  });

  it('readChain propaga not_found si falta un eslabón', async () => {
    const store = createMemoryHandoffStore();
    await assert.rejects(
      () => readChain(store, 'relay-root'),
      (error: unknown) => isHandoffError(error, 'not_found'),
    );
  });

  it('la cadena también se reconstruye desde archivos', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'handoff-relay-'));
    const store = nodeFsStore({ dir });
    try {
      const root = draft('relay-root');
      const child = fixtureHandoff({ id: 'relay-child', parent: 'relay-root' });
      await store.write(root);
      await store.write(child);
      assert.deepEqual(await readChain(store, 'relay-child'), [root, child]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('un id de relevo inválido se rechaza antes de leer', async () => {
    assert.throws(
      () => createHandoff(draft('mal id'), { id: 'mal id' }),
      (error: unknown) => isHandoffError(error, 'invalid_handoff'),
    );
    const store = createMemoryHandoffStore();
    await assert.rejects(
      () => readChain(store, 'mal id'),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
  });
});
