// Caché medida: el medidor nunca inventa tokens de caché. Solo acepta una
// CacheMeasurement con origen y fecha, o el resultado de una CacheProbe real
// inyectada por el llamador. Sin evidencia, la operación se marca "sin medir".

import { ContextMeterError } from './errors.ts';
import { requireCount, requireIso, requireText } from './validate.ts';
import type { CacheMeasurement, CacheSummary, TokenCounts } from './types.ts';

export function assertCacheMeasurement(value: unknown, label = 'cache'): CacheMeasurement {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContextMeterError('invalid_measurement', `${label} debe ser un objeto con medición real`);
  }
  const raw = value as Record<string, unknown>;
  return {
    source: requireText(raw.source, `${label}.source`, 'invalid_measurement'),
    reads: raw.reads === undefined ? 0 : requireCount(raw.reads, `${label}.reads`, 'invalid_measurement'),
    writes: raw.writes === undefined ? 0 : requireCount(raw.writes, `${label}.writes`, 'invalid_measurement'),
    at: requireIso(raw.at, `${label}.at`, 'invalid_measurement'),
  };
}

export function cacheCoverage(measuredOperations: number, unmeasuredOperations: number): number {
  const measured = requireCount(measuredOperations, 'measuredOperations', 'invalid_measurement');
  const unmeasured = requireCount(unmeasuredOperations, 'unmeasuredOperations', 'invalid_measurement');
  const total = measured + unmeasured;
  return total === 0 ? 0 : Math.round((measured / total) * 10_000) / 10_000;
}

/** Tasa de aciertos sobre tokens de entrada medidos. Sin entrada, dato ausente. */
export function cacheHitRate(tokens: TokenCounts): number | null {
  const input = requireCount(tokens?.input, 'tokens.input');
  const reads = requireCount(tokens?.cacheRead, 'tokens.cacheRead');
  const denominator = input + reads;
  return denominator === 0 ? null : Math.round((reads / denominator) * 10_000) / 10_000;
}

export function summarizeCache(tokens: TokenCounts, measuredOperations: number, unmeasuredOperations: number): CacheSummary {
  return {
    reads: requireCount(tokens?.cacheRead, 'tokens.cacheRead'),
    writes: requireCount(tokens?.cacheWrite, 'tokens.cacheWrite'),
    measuredOperations,
    unmeasuredOperations,
    coverage: cacheCoverage(measuredOperations, unmeasuredOperations),
    hitRate: cacheHitRate(tokens),
  };
}
