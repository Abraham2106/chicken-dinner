// Suite de contrato de HandoffStore. Todo adapter del puerto (memoria,
// node:fs, HTTP remoto) debe pasarla tal cual: describe comportamiento
// observable, no el transporte. Ningún caso está marcado como skip/todo.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HandoffError, isHandoffError } from '../src/index.ts';
import { fixtureHandoff } from '../src/testing.ts';
import type { Handoff, HandoffStore } from '../src/index.ts';

export interface StoreHarness {
  readonly store: HandoffStore;
  cleanup(): void | Promise<void>;
}

export type StoreFactory = () => StoreHarness | Promise<StoreHarness>;

async function expectCode(body: () => Promise<unknown>, code: string): Promise<HandoffError> {
  try {
    await body();
  } catch (error) {
    assert.ok(isHandoffError(error), `se esperaba HandoffError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`se esperaba el error ${code}`);
}

export function runStoreContract(adapter: string, factory: StoreFactory): void {
  describe(`contrato HandoffStore (${adapter})`, () => {
    const scenario = (name: string, body: (store: HandoffStore) => Promise<void>): void => {
      it(name, async () => {
        const harness = await factory();
        try {
          await body(harness.store);
        } finally {
          await harness.cleanup();
        }
      });
    };

    scenario('escribe y lee las siete secciones sin perderlas', async (store) => {
      const handoff = fixtureHandoff({ id: 'contract-1' });
      await store.write(handoff);
      assert.deepEqual(await store.read('contract-1'), handoff);
    });

    scenario('sobrescribir el mismo id devuelve la versión nueva', async (store) => {
      await store.write(fixtureHandoff({ id: 'contract-1' }));
      const revised = fixtureHandoff({
        id: 'contract-1',
        status: { phase: 'terminado', summary: 'relevo cerrado' },
      });
      await store.write(revised);
      const read = await store.read('contract-1');
      assert.equal(read.status.phase, 'terminado');
      assert.equal(read.status.summary, 'relevo cerrado');
    });

    scenario('un id inexistente falla con not_found, no con un relevo vacío', async (store) => {
      const error = await expectCode(() => store.read('contract-ausente'), 'not_found');
      assert.match(error.message, /contract-ausente/);
    });

    scenario('list devuelve los ids ordenados', async (store) => {
      assert.deepEqual(await store.list(), []);
      await store.write(fixtureHandoff({ id: 'contract-z' }));
      await store.write(fixtureHandoff({ id: 'contract-a' }));
      assert.deepEqual(await store.list(), ['contract-a', 'contract-z']);
    });

    scenario('rechaza un relevo inválido antes de persistirlo', async (store) => {
      await expectCode(() => store.write({} as unknown as Handoff), 'invalid_handoff');
      assert.deepEqual(await store.list(), []);
    });
  });
}
