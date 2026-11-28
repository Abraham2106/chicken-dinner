import { describe, it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TasksClient } from '../src/tasks.ts';
import { FileProgressStore } from '../src/steps.ts';
import { createFakeTasksServer, MemoryProgressStore } from '../src/testing.ts';
import { runTasksContract, runProgressStoreContract } from './contract.ts';

runTasksContract('servidor Tasks falso', async () => {
  const server = createFakeTasksServer();
  return {
    client: new TasksClient(server.transport),
    failNext: server.failNext,
    cleanup: async () => undefined,
  };
});

runProgressStoreContract('memoria', async () => ({ store: new MemoryProgressStore(), cleanup: async () => undefined }));

runProgressStoreContract('archivo JSON atómico', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sprite-runtime-progress-'));
  return {
    store: new FileProgressStore({ baseDir: dir }),
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
});

describe('archivo de marca', () => {
  it('sobrevive a una nueva instancia del store (simula cold boot)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sprite-runtime-progress-'));
    try {
      const first = new FileProgressStore({ baseDir: dir });
      await first.save({
        version: 1,
        jobId: 'persist',
        completed: ['descargar'],
        updatedAtMs: 42,
        lastBootId: 'boot-1',
      });
      const second = new FileProgressStore({ baseDir: dir });
      assertDeep(await second.load('persist'), ['descargar']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function assertDeep(mark: { completed: readonly string[] } | null, expected: readonly string[]): void {
  if (mark === null) throw new Error('marca perdida tras reinicio');
  if (mark.completed.length !== expected.length || mark.completed.some((id, i) => id !== expected[i])) {
    throw new Error('la marca no sobrevivió');
  }
}
