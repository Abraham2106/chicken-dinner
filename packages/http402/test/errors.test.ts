import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HTTP402_ERROR_CODES, Http402Error, asHttp402Error, isHttp402Error } from '../src/errors.ts';

describe('errores tipados', () => {
  it('guarda código, estado, causa e id de prueba', () => {
    const cause = new Error('raíz');
    const error = new Http402Error('api_error', 'falló la API', { status: 403, cause, proofId: 'p-1' });
    assert.equal(error.name, 'Http402Error');
    assert.equal(error.code, 'api_error');
    assert.equal(error.status, 403);
    assert.equal(error.cause, cause);
    assert.equal(error.proofId, 'p-1');
    assert.ok(error instanceof Error);
  });

  it('isHttp402Error filtra opcionalmente por código', () => {
    const error = new Http402Error('budget_exceeded', 'tope');
    assert.equal(isHttp402Error(error), true);
    assert.equal(isHttp402Error(error, 'budget_exceeded'), true);
    assert.equal(isHttp402Error(error, 'approval_denied'), false);
    assert.equal(isHttp402Error(new Error('otro')), false);
  });

  it('asHttp402Error no reenvuelve errores ya tipados', () => {
    const original = new Http402Error('transport', 'red');
    assert.equal(asHttp402Error(original, 'api_error', 'otro'), original);
    const wrapped = asHttp402Error(new Error('boom'), 'payment_failed', 'no se pudo firmar');
    assert.equal(wrapped.code, 'payment_failed');
    assert.equal(wrapped.message, 'no se pudo firmar');
  });

  it('mantiene estable el catálogo de códigos', () => {
    assert.deepEqual([...HTTP402_ERROR_CODES], [
      'invalid_option',
      'transport',
      'invalid_challenge',
      'unsupported_scheme',
      'approval_required',
      'approval_denied',
      'budget_exceeded',
      'invalid_proof',
      'payment_rejected',
      'payment_failed',
      'api_error',
    ]);
  });
});
