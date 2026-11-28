import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GatewayError,
  classifyStatus,
  isGatewayError,
  isRetryableCode,
  isRetryableStatus,
} from '../src/errors.ts';

describe('errores tipados', () => {
  it('clasifica estados HTTP sin confundir 401/403 con "no"', () => {
    assert.equal(classifyStatus(401), 'auth');
    assert.equal(classifyStatus(403), 'forbidden');
    assert.equal(classifyStatus(404), 'not_found');
    assert.equal(classifyStatus(408), 'timeout');
    assert.equal(classifyStatus(429), 'rate_limited');
    assert.equal(classifyStatus(500), 'server');
    assert.equal(classifyStatus(599), 'server');
    assert.equal(classifyStatus(409), 'http');
    assert.equal(classifyStatus(200), 'http');
  });

  it('solo reintenta fallos pasajeros', () => {
    for (const code of ['transport', 'timeout', 'rate_limited', 'server'] as const) {
      assert.equal(isRetryableCode(code), true);
    }
    for (const code of ['auth', 'forbidden', 'not_found', 'http', 'invalid', 'parse'] as const) {
      assert.equal(isRetryableCode(code), false);
    }
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(404), false);
  });

  it('serializa el error con request id y sin cause', () => {
    const cause = new Error('secret-token-en-la-causa');
    const error = new GatewayError('forbidden', 'HTTP 403', {
      cause,
      status: 403,
      requestId: 'req-1',
      retryable: false,
      attempts: 1,
    });
    const json = error.toJSON();
    assert.equal(json.code, 'forbidden');
    assert.equal(json.requestId, 'req-1');
    assert.equal(json.status, 403);
    assert.equal(Object.hasOwn(json, 'cause'), false);
    assert.equal(isGatewayError(error, 'forbidden'), true);
    assert.equal(isGatewayError(error, 'auth'), false);
    assert.equal(isGatewayError(cause), false);
  });
});
