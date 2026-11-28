// Suite de contrato: todo transporte Tasks y todo ProgressStore deben pasarla.
// Se instancia con servidores falsos; ninguna prueba abre la red real.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isRuntimeError } from '../src/errors.ts';
import { TasksClient } from '../src/tasks.ts';
import type { ProgressMark, ProgressStore } from '../src/steps.ts';

export interface TasksHarness {
  readonly client: TasksClient;
  failNext(status: number): void;
  cleanup(): Promise<void>;
}

export type TasksFactory = () => Promise<TasksHarness>;

async function expectCode(promise: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await promise();
  } catch (error) {
    assert.ok(isRuntimeError(error), `se esperaba RuntimeError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

export function runTasksContract(name: string, factory: TasksFactory): void {
  describe(`contrato Tasks API (${name})`, () => {
    it('crea, obtiene y lista tareas', async () => {
      const harness = await factory();
      try {
        await harness.client.create('agent', '5m');
        const got = await harness.client.get('agent');
        assert.equal(got.name, 'agent');
        assert.ok(Date.parse(got.expiresAt) > Date.parse(got.startedAt));
        const all = await harness.client.list();
        assert.equal(all.length, 1);
        assert.equal(all[0]?.name, 'agent');
      } finally {
        await harness.cleanup();
      }
    });

    it('upsert crea y refresca sin perder el inicio', async () => {
      const harness = await factory();
      try {
        const first = await harness.client.upsert('worker', 300);
        const second = await harness.client.refresh('worker', '5m');
        assert.equal(second.startedAt, first.startedAt);
        assert.ok(Date.parse(second.expiresAt) >= Date.parse(first.expiresAt));
      } finally {
        await harness.cleanup();
      }
    });

    it('duplicado es conflict y missing es not_found, nunca null', async () => {
      const harness = await factory();
      try {
        await harness.client.create('dup', '1m');
        await expectCode(() => harness.client.create('dup', '1m'), 'conflict');
        await expectCode(() => harness.client.get('absent'), 'not_found');
        await expectCode(() => harness.client.remove('absent'), 'not_found');
      } finally {
        await harness.cleanup();
      }
    });

    it('borra la tarea', async () => {
      const harness = await factory();
      try {
        await harness.client.create('gone', '1m');
        await harness.client.remove('gone');
        assert.equal((await harness.client.list()).length, 0);
        await expectCode(() => harness.client.get('gone'), 'not_found');
      } finally {
        await harness.cleanup();
      }
    });

    it('propaga errores HTTP como http_status', async () => {
      const harness = await factory();
      try {
        harness.failNext(503);
        await expectCode(() => harness.client.list(), 'http_status');
      } finally {
        await harness.cleanup();
      }
    });
  });
}

export interface ProgressStoreHarness {
  readonly store: ProgressStore;
  cleanup(): Promise<void>;
}

export type ProgressStoreFactory = () => Promise<ProgressStoreHarness>;

export function runProgressStoreContract(name: string, factory: ProgressStoreFactory): void {
  describe(`contrato ProgressStore (${name})`, () => {
    it('devuelve null si no hay marca', async () => {
      const harness = await factory();
      try {
        assert.equal(await harness.store.load('nuevo'), null);
      } finally {
        await harness.cleanup();
      }
    });

    it('guarda y lee una marca con sus pasos completados', async () => {
      const harness = await factory();
      try {
        const mark: ProgressMark = {
          version: 1,
          jobId: 'job-1',
          completed: ['a', 'b'],
          updatedAtMs: 1_234,
          lastBootId: 'boot-9',
        };
        await harness.store.save(mark);
        assert.deepEqual(await harness.store.load('job-1'), mark);
      } finally {
        await harness.cleanup();
      }
    });

    it('sobrescribe y borra la marca', async () => {
      const harness = await factory();
      try {
        await harness.store.save({
          version: 1,
          jobId: 'job-2',
          completed: ['a'],
          updatedAtMs: 1,
          lastBootId: 'boot-0',
        });
        await harness.store.save({
          version: 1,
          jobId: 'job-2',
          completed: ['a', 'b'],
          updatedAtMs: 2,
          lastBootId: 'boot-0',
        });
        assert.deepEqual((await harness.store.load('job-2'))?.completed, ['a', 'b']);
        await harness.store.clear('job-2');
        assert.equal(await harness.store.load('job-2'), null);
      } finally {
        await harness.cleanup();
      }
    });
  });
}
