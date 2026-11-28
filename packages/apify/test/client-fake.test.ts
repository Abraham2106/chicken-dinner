import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isApifyError, WEBSITE_CONTENT_CRAWLER_ACTOR } from '../src/index.ts';
import { createFakeApify, createManualClock } from '../src/testing.ts';
import { runApifyContract, type ContractFixture } from './contract.ts';

runApifyContract('fake en memoria', async (): Promise<ContractFixture> => {
  const fake = createFakeApify();
  return {
    client: fake.client,
    teardown: async () => undefined,
    inputOf: async (runId: string) => fake.inputs.get(runId) ?? null,
  };
});

describe('fake de testing', () => {
  it('el reloj manual avanza solo cuando se le pide', () => {
    const clock = createManualClock(1000);
    assert.equal(clock.now(), 1000);
    clock.advance(50);
    assert.equal(clock.now(), 1050);
    clock.set(2000);
    assert.equal(clock.now(), 2000);
  });

  it('los runs avanzan con las lecturas y quedan listos para inspección', async () => {
    const fake = createFakeApify({ pollTicksToFinish: 3 });
    const run = await fake.client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, { a: 1 });
    assert.equal(fake.runs.get(run.id)?.status, 'RUNNING');
    await fake.client.getRun(run.id);
    assert.equal(fake.runs.get(run.id)?.status, 'RUNNING');
    const done = await fake.client.waitForRun(run.id, { pollIntervalMs: 0 });
    assert.equal(done.status, 'SUCCEEDED');
    assert.equal(fake.runs.get(run.id)?.status, 'SUCCEEDED');
    assert.ok(fake.requests.length >= 3);
  });

  it('gracefully queda registrado en la petición de abort', async () => {
    const fake = createFakeApify();
    const run = await fake.client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
    await fake.client.abortRun(run.id, { gracefully: true });
    assert.ok(fake.requests.some((request) => request.target.includes('/abort?gracefully=1')));
  });

  it('timeout con reloj manual: el tiempo avanza en cada espera', async () => {
    const clock = createManualClock();
    const fake = createFakeApify({
      now: clock.now,
      pollTicksToFinish: 1000,
      sleep: async (ms: number) => clock.advance(ms),
    });
    const run = await fake.client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
    await assert.rejects(
      fake.client.waitForRun(run.id, { pollIntervalMs: 5, timeoutMs: 20 }),
      (error: unknown) => isApifyError(error, 'timeout') && error.runId === run.id,
    );
  });
});
