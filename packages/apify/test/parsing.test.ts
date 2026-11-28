import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isApifyError, paginationTotal, parseDatasetItems, parseRun, parseStoreSearch } from '../src/index.ts';

function minimalRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'run-1',
    actId: 'apify/actor',
    status: 'RUNNING',
    startedAt: '2026-11-27T12:00:00.000Z',
    finishedAt: null,
    defaultDatasetId: 'ds-1',
    buildId: 'build-1',
    ...overrides,
  };
}

describe('parsers estrictos de respuestas', () => {
  it('parseRun conserva null para coste no reportado', () => {
    const run = parseRun(minimalRun());
    assert.equal(run.id, 'run-1');
    assert.equal(run.status, 'RUNNING');
    assert.equal(run.usageTotalUsd, null);
    assert.equal(run.computeUnits, null);
    assert.deepEqual(run.usage, null);
  });

  it('parseRun lee status TIMED-OUT y el desglose de uso', () => {
    const run = parseRun(minimalRun({
      status: 'TIMED-OUT',
      usage: { ACTOR_COMPUTE_UNITS: 2 },
      usageUsd: { ACTOR_COMPUTE_UNITS: 0.5 },
      usageTotalUsd: 0.5,
      stats: { computeUnits: 2 },
      options: { maxTotalChargeUsd: 10 },
    }));
    assert.equal(run.status, 'TIMED-OUT');
    assert.equal(run.usage?.['ACTOR_COMPUTE_UNITS'], 2);
    assert.equal(run.usageUsd?.['ACTOR_COMPUTE_UNITS'], 0.5);
    assert.equal(run.computeUnits, 2);
    assert.equal(run.maxTotalChargeUsd, 10);
  });

  it('un status desconocido o un id ausente son error de parseo', () => {
    assert.throws(() => parseRun(minimalRun({ status: 'FINISHED' })), (e: unknown) => isApifyError(e, 'parse'));
    const missing = minimalRun();
    delete missing['id'];
    assert.throws(() => parseRun(missing), (e: unknown) => isApifyError(e, 'parse'));
  });

  it('un desglose con valores no numéricos no se descarta en silencio', () => {
    assert.throws(
      () => parseRun(minimalRun({ usage: { ACTOR_COMPUTE_UNITS: 'mucho' } })),
      (e: unknown) => isApifyError(e, 'parse'),
    );
  });

  it('dataset items exige un array de objetos', () => {
    assert.deepEqual(parseDatasetItems([{ n: 1 }, { n: 2 }]), [{ n: 1 }, { n: 2 }]);
    assert.throws(() => parseDatasetItems({ items: [] }), (e: unknown) => isApifyError(e, 'parse'));
    assert.throws(() => parseDatasetItems(['no-objeto']), (e: unknown) => isApifyError(e, 'parse'));
  });

  it('el total de paginación ausente es null, nunca 0', () => {
    assert.equal(paginationTotal({}), null);
    assert.equal(paginationTotal({ 'x-apify-pagination-total': '42' }), 42);
    assert.equal(paginationTotal({ 'x-apify-pagination-total': 'abc' }), null);
  });

  it('parseStoreSearch expone totalUsers y totalRuns como señales', () => {
    const parsed = parseStoreSearch({
      total: 1, count: 1, offset: 0, limit: 100, desc: false,
      items: [{
        id: 'a', name: 'actor', username: 'apify', title: 'Actor', categories: ['web'],
        isVerified: true, stats: { totalUsers: 100, totalRuns: 500, actorReviewCount: 3 },
      }],
    });
    assert.equal(parsed.items[0]!.signals.users, 100);
    assert.equal(parsed.items[0]!.signals.runs, 500);
    assert.equal(parsed.items[0]!.signals.users30Days, null);
  });
});
