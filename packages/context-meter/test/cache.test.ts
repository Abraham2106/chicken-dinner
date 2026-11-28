import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertCacheMeasurement, cacheCoverage, cacheHitRate, summarizeCache } from '../src/cache.ts';
import { isContextMeterError } from '../src/errors.ts';
import type { TokenCounts } from '../src/types.ts';

const TOKENS: TokenCounts = { input: 75, output: 10, cacheRead: 25, cacheWrite: 5 };

test('assertCacheMeasurement conserva origen, fecha y conteos medidos', () => {
  const measurement = assertCacheMeasurement({
    source: 'provider:anthropic-usage',
    reads: 25,
    writes: 5,
    at: '2026-11-27T00:00:00.000Z',
  });
  assert.deepEqual(measurement, {
    source: 'provider:anthropic-usage',
    reads: 25,
    writes: 5,
    at: '2026-11-27T00:00:00.000Z',
  });
});

test('assertCacheMeasurement admite reads o writes ausentes como cero', () => {
  const measurement = assertCacheMeasurement({ source: 'sonda', at: '2026-11-27T00:00:00.000Z' });
  assert.equal(measurement.reads, 0);
  assert.equal(measurement.writes, 0);
});

test('assertCacheMeasurement rechaza mediciones incompletas con error tipado', () => {
  const bad = [
    null,
    [],
    { reads: 1, at: '2026-11-27T00:00:00.000Z' },
    { source: 'sonda', reads: -1, at: '2026-11-27T00:00:00.000Z' },
    { source: 'sonda', reads: 0.5, at: '2026-11-27T00:00:00.000Z' },
    { source: 'sonda', reads: 1, at: 'no-es-fecha' },
  ];
  for (const value of bad) {
    assert.throws(
      () => assertCacheMeasurement(value),
      (error: unknown) => isContextMeterError(error, 'invalid_measurement'),
    );
  }
});

test('cacheCoverage distingue ausencia de medición de medición completa', () => {
  assert.equal(cacheCoverage(0, 0), 0);
  assert.equal(cacheCoverage(1, 3), 0.25);
  assert.equal(cacheCoverage(2, 1), 0.6667);
  assert.equal(cacheCoverage(3, 0), 1);
});

test('cacheHitRate solo usa tokens de entrada y devuelve null sin denominador', () => {
  assert.equal(cacheHitRate(TOKENS), 0.25);
  assert.equal(cacheHitRate({ input: 0, output: 10, cacheRead: 0, cacheWrite: 0 }), null);
  assert.equal(cacheHitRate({ input: 0, output: 0, cacheRead: 100, cacheWrite: 0 }), 1);
});

test('summarizeCache reporta lecturas, escrituras, cobertura y aciertos', () => {
  assert.deepEqual(summarizeCache(TOKENS, 2, 1), {
    reads: 25,
    writes: 5,
    measuredOperations: 2,
    unmeasuredOperations: 1,
    coverage: 0.6667,
    hitRate: 0.25,
  });
});
