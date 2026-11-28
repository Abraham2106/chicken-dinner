import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryWorkerPort, WorkerPermissionError } from '../src/worker.ts';

test('WorkerPort rejects writes under read-only permission and preserves compatible calls', async () => {
  const worker = createMemoryWorkerPort({ search: ['read result'], write: ['should not run'] });
  const catalog = { search: 'read', write: 'write' } as const;
  await assert.rejects(worker.run({ service: 'write', input: { value: 1 }, permission: 'read-only', catalog }), WorkerPermissionError);
  assert.deepEqual((await worker.run({ service: 'search', input: {}, permission: 'read-only', catalog })).items, ['read result']);
  assert.deepEqual((await worker.run({ service: 'write', input: {}, permission: 'direct', catalog })).items, ['should not run']);
});
