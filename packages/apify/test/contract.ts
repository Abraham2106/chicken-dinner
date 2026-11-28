// Suite de contrato del puerto ApifyClient. La pasan tanto el cliente HTTP
// (contra servidor falso) como el fake en memoria de testing.ts.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isApifyError, type ActorSelection } from '../src/index.ts';
import { chooseStoreActor } from '../src/selection.ts';
import type { ApifyClient } from '../src/types.ts';

export interface ContractFixture {
  readonly client: ApifyClient;
  teardown(): Promise<void>;
  // Input que el adapter registró para una corrida, si puede observarse.
  inputOf?(runId: string): Promise<unknown>;
}

export type ContractFactory = () => Promise<ContractFixture>;

export function runApifyContract(label: string, make: ContractFactory): void {
  describe(`contrato ApifyClient: ${label}`, () => {
    async function withClient(run: (client: ApifyClient) => Promise<void>): Promise<void> {
      const fixture = await make();
      try {
        await run(fixture.client);
      } finally {
        await fixture.teardown();
      }
    }

    it('correr un Actor devuelve run_id y estado', () =>
      withClient(async (client) => {
        const run = await client.startActor('apify/website-content-crawler', { marcador: 'contrato' });
        assert.ok(run.id.length > 0);
        assert.equal(run.actId, 'apify/website-content-crawler');
        assert.equal(run.status, 'RUNNING');
        assert.equal(run.usageTotalUsd, null);
        const polled = await client.getRun(run.id);
        assert.equal(polled.id, run.id);
      }));

    it('el input tipado se registra sin alterarse en la corrida', async () => {
      const fixture = await make();
      try {
        const input = { marcador: 'contrato', maxCrawlPages: 3 };
        const run = await fixture.client.startActor('apify/website-content-crawler', input);
        if (fixture.inputOf !== undefined) {
          assert.deepEqual(await fixture.inputOf(run.id), input);
        }
      } finally {
        await fixture.teardown();
      }
    });

    it('waitForRun hace polling hasta un estado terminal y expone costo y uso', () =>
      withClient(async (client) => {
        const started = await client.startActor('apify/website-content-crawler', {});
        const finished = await client.waitForRun(started.id, { pollIntervalMs: 0, timeoutMs: 5000 });
        assert.equal(finished.id, started.id);
        assert.equal(finished.status, 'SUCCEEDED');
        assert.ok(finished.finishedAt !== null);
        assert.ok(finished.usageTotalUsd !== null && finished.usageTotalUsd > 0);
        assert.ok(finished.computeUnits !== null && finished.computeUnits > 0);
        const report = await client.usageOf(started.id);
        assert.equal(report.runId, started.id);
        assert.equal(report.status, 'SUCCEEDED');
        assert.equal(report.usageTotalUsd, finished.usageTotalUsd);
        assert.equal(report.computeUnits, finished.computeUnits);
      }));

    it('abortar una corrida activa devuelve estado ABORTED', () =>
      withClient(async (client) => {
        const started = await client.startActor('apify/website-content-crawler', {});
        const aborted = await client.abortRun(started.id, { gracefully: true });
        assert.equal(aborted.id, started.id);
        assert.equal(aborted.status, 'ABORTED');
        assert.ok(aborted.finishedAt !== null);
      }));

    it('getDataset informa itemCount y listDatasetItems pagina por offset/limit', () =>
      withClient(async (client) => {
        const meta = await client.getDataset('ds-contract');
        assert.equal(meta.id, 'ds-contract');
        assert.equal(meta.itemCount, 5);
        const first = await client.listDatasetItems<{ n: number }>('ds-contract', { offset: 0, limit: 2 });
        assert.equal(first.items.length, 2);
        assert.equal(first.count, 2);
        assert.equal(first.total, 5);
        const second = await client.listDatasetItems<{ n: number }>('ds-contract', { offset: 2, limit: 2 });
        assert.deepEqual(second.items.map((item) => item.n), [3, 4]);
        const third = await client.listDatasetItems<{ n: number }>('ds-contract', { offset: 4, limit: 2 });
        assert.deepEqual(third.items.map((item) => item.n), [5]);
      }));

    it('iterateDatasetItems recorre todo el dataset y respeta maxItems', () =>
      withClient(async (client) => {
        const all: number[] = [];
        for await (const item of client.iterateDatasetItems<{ n: number }>('ds-contract', { pageSize: 2 })) {
          all.push(item.n);
        }
        assert.deepEqual(all, [1, 2, 3, 4, 5]);
        const limited: number[] = [];
        for await (const item of client.iterateDatasetItems<{ n: number }>('ds-contract', { pageSize: 2, maxItems: 3 })) {
          limited.push(item.n);
        }
        assert.deepEqual(limited, [1, 2, 3]);
      }));

    it('searchStore devuelve señales de uso y chooseStoreActor registra el criterio', () =>
      withClient(async (client) => {
        const result = await client.searchStore({ search: 'crawler', limit: 10 });
        assert.ok(result.items.length > 0);
        assert.ok(result.items.every((actor) => typeof actor.signals.users === 'number'));
        assert.ok(result.items.every((actor) => 'runs' in actor.signals));
        const all = await client.searchStore();
        const selection: ActorSelection = chooseStoreActor(
          all,
          { minTotalRuns: 1000, minTotalUsers: 100, minRating: 4, requireVerified: true },
          () => new Date('2026-11-27T12:00:00.000Z'),
        );
        assert.equal(selection.considered, 2);
        assert.deepEqual(selection.criterion, { minTotalRuns: 1000, minTotalUsers: 100, minRating: 4, requireVerified: true });
        assert.equal(selection.evaluatedAt, '2026-11-27T12:00:00.000Z');
        assert.ok(selection.chosen);
        assert.equal(selection.chosen.actor.name, 'website-content-crawler');
        assert.ok(selection.chosen.reasons.length > 0);
        assert.equal(selection.rejected.length, 1);
        assert.ok(selection.rejected[0]!.reasons.some((reason) => reason.includes('totalRuns')));
      }));

    it('un recurso inexistente es error tipado, no "no" ni lista vacía', () =>
      withClient(async (client) => {
        await assert.rejects(
          client.getRun('no-existe'),
          (error: unknown) => isApifyError(error, 'not_found'),
        );
        await assert.rejects(
          client.listDatasetItems('no-existe'),
          (error: unknown) => isApifyError(error, 'not_found'),
        );
      }));
  });
}
