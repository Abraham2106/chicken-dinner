import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import {
  DEFAULT_RETRY_POLICY,
  backoffDelay,
  mergeRetryPolicy,
  sleep,
  type RetryEnv,
} from '../src/retry.ts';

const env: RetryEnv = { sleep, random: () => 0.25 };

describe('reintentos', () => {
  it('el backoff crece, respeta el techo y aplica jitter', () => {
    const policy = { ...DEFAULT_RETRY_POLICY, baseDelayMs: 100, maxDelayMs: 1_000, jitter: false, factor: 2 };
    assert.equal(backoffDelay(1, policy, env), 100);
    assert.equal(backoffDelay(2, policy, env), 200);
    assert.equal(backoffDelay(5, policy, env), 1_000);
    assert.equal(backoffDelay(6, policy, env), 1_000);
    assert.equal(backoffDelay(1, { ...policy, jitter: true }, env), 62.5);
  });

  it('valora la política inyectada', () => {
    assert.deepEqual(mergeRetryPolicy({ maxAttempts: 1 }).maxAttempts, 1);
    assert.throws(() => mergeRetryPolicy({ maxAttempts: 0 }), GatewayError);
    assert.throws(() => mergeRetryPolicy({ maxAttempts: 21 }), GatewayError);
    assert.throws(() => mergeRetryPolicy({ baseDelayMs: -1 }), GatewayError);
    assert.throws(() => mergeRetryPolicy({ maxDelayMs: 1, baseDelayMs: 2 }), GatewayError);
    assert.throws(() => mergeRetryPolicy({ factor: 0.5 }), GatewayError);
  });

  it('interrumpe una espera con AbortSignal', async () => {
    const controller = new AbortController();
    const pending = sleep(10_000, controller.signal);
    controller.abort();
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.code, 'aborted');
      return true;
    });
  });

  it('una espera ya abortada no crea temporizador', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(sleep(1, controller.signal), GatewayError);
  });
});
