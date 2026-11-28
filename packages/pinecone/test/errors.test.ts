import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PineconeError,
  apiErrorDetail,
  assertStatus,
  errorCodeForStatus,
  isPineconeError,
  redactSecrets,
  transportError,
} from '../src/errors.ts';

describe('errores tipados', () => {
  it('mapea estados documentados a códigos estables', () => {
    assert.equal(errorCodeForStatus(400), 'invalid_input');
    assert.equal(errorCodeForStatus(401), 'auth');
    assert.equal(errorCodeForStatus(403), 'auth');
    assert.equal(errorCodeForStatus(404), 'not_found');
    assert.equal(errorCodeForStatus(409), 'already_exists');
    assert.equal(errorCodeForStatus(429), 'rate_limited');
    assert.equal(errorCodeForStatus(500), 'api');
  });

  it('parsea ErrorResponse, rpcStatus y texto plano', () => {
    assert.deepEqual(apiErrorDetail('{"status":400,"error":{"code":"INVALID_ARGUMENT","message":"mal"}}'), {
      code: 'INVALID_ARGUMENT',
      message: 'mal',
    });
    assert.deepEqual(apiErrorDetail('{"code":5,"message":"not found"}'), { code: null, message: 'not found' });
    assert.deepEqual(apiErrorDetail('Invalid API key'), { code: null, message: '' });
    assert.deepEqual(apiErrorDetail('{no json'), { code: null, message: '' });
  });

  it('nunca devuelve "no" ni lista vacía: lanza para cualquier error', () => {
    assert.doesNotThrow(() => assertStatus(202, '', 'POST data', 'data'));
    assert.throws(
      () => assertStatus(404, '{"error":{"code":"NOT_FOUND","message":"Index x not found."}}', 'GET control', 'control'),
      (error: unknown) => {
        assert.ok(isPineconeError(error, 'not_found'));
        if (!isPineconeError(error)) return false;
        assert.equal(error.status, 404);
        assert.equal(error.apiCode, 'NOT_FOUND');
        assert.equal(error.plane, 'control');
        return true;
      },
    );
  });

  it('no filtra llaves ni URLs completas en mensajes de error', () => {
    const secret = 'pcsk_super_secreto_no_loguear';
    assert.throws(
      () => assertStatus(401, `Invalid API key ${secret}?token=${secret}`, 'GET data', 'data'),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes(secret), false);
        return true;
      },
    );
    assert.throws(
      () => assertStatus(400, JSON.stringify({ error: { code: 'INVALID_ARGUMENT', message: `clave ${secret}` } }), 'POST data', 'data'),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes(secret), false);
        assert.ok(error.message.includes('[redacted]'));
        return true;
      },
    );
    assert.equal(redactSecrets('Bearer abc.def?x=1'), 'Bearer [redacted]');
    const error = transportError('petición a api.pinecone.io?token=secreto', new Error('boom'));
    assert.equal(error.message.includes('token=secreto'), false);
    assert.equal(error.code, 'transport');
    assert.ok(error.cause instanceof Error);
  });

  it('isPineconeError distingue códigos', () => {
    const error = new PineconeError('schema_mismatch', 'no sirve');
    assert.equal(isPineconeError(error), true);
    assert.equal(isPineconeError(error, 'schema_mismatch'), true);
    assert.equal(isPineconeError(error, 'not_found'), false);
    assert.equal(isPineconeError(new Error('otro')), false);
  });
});
