import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOllamaError } from '../src/errors.ts';
import {
  EMPTY_USAGE,
  cacheHitRatio,
  durationMs,
  generatedTokensPerSecond,
  normalizeNativeUsage,
  normalizeOpenAiUsage,
} from '../src/usage.ts';

test('normaliza métricas nativas con caché y duraciones', () => {
  const usage = normalizeNativeUsage({
    prompt_eval_count: 11,
    prompt_eval_cached_count: 8,
    eval_count: 18,
    total_duration: 174_560_334,
    load_duration: 101_397_084,
    prompt_eval_duration: 13_074_791,
    eval_duration: 52_479_709,
  });
  assert.equal(usage.reported, true);
  assert.equal(usage.promptEvalCount, 11);
  assert.equal(usage.promptEvalCachedCount, 8);
  assert.equal(usage.evalCount, 18);
  assert.equal(durationMs(usage.totalDurationNs), 174.560334);
  assert.ok(Math.abs(cacheHitRatio(usage) - 8 / 11) < 1e-9);
  assert.ok(generatedTokensPerSecond(usage) > 300);
});

test('ausencia de métricas se distingue de cero tokens', () => {
  assert.deepEqual(normalizeNativeUsage({}), EMPTY_USAGE);
  const zero = normalizeNativeUsage({ prompt_eval_count: 0, eval_count: 0 });
  assert.equal(zero.reported, true);
  assert.equal(zero.evalCount, 0);
  assert.equal(cacheHitRatio(zero), 0);
});

test('métricas malformadas lanzan error en vez de convertirse en cero', () => {
  assert.throws(
    () => normalizeNativeUsage({ prompt_eval_count: 'muchos' }),
    (error: unknown) => isOllamaError(error, 'protocol'),
  );
  assert.throws(
    () => normalizeOpenAiUsage({ prompt_tokens: -1 }),
    (error: unknown) => isOllamaError(error, 'protocol'),
  );
});

test('normaliza uso de OpenAI con cached_tokens opcional', () => {
  const usage = normalizeOpenAiUsage({
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 64 },
  });
  assert.equal(usage.promptEvalCount, 100);
  assert.equal(usage.promptEvalCachedCount, 64);
  assert.equal(usage.evalCount, 20);
  assert.equal(usage.totalDurationNs, 0);
  assert.deepEqual(normalizeOpenAiUsage(undefined), EMPTY_USAGE);
  assert.deepEqual(normalizeOpenAiUsage({ prompt_tokens: 1 }), {
    ...EMPTY_USAGE,
    promptEvalCount: 1,
    reported: true,
  });
});
