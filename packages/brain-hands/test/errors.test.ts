import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BRAIN_HANDS_ERROR_CODES,
  BrainHandsError,
  asBrainHandsError,
  invalidArgument,
  isBrainHandsError,
} from '../src/errors.ts';

describe('errores tipados', () => {
  it('llevan código, estado y detalles inmutables por copia', () => {
    const details = { attempts: 2, safe: true };
    const error = new BrainHandsError('provider_failed', 'fallo del proveedor', { status: 502, details });
    details.attempts = 9;
    assert.equal(error.name, 'BrainHandsError');
    assert.equal(error.code, 'provider_failed');
    assert.equal(error.status, 502);
    assert.deepEqual(error.details, { attempts: 2, safe: true });
    assert.ok(BRAIN_HANDS_ERROR_CODES.includes(error.code));
  });

  it('isBrainHandsError filtra por código', () => {
    const error = new BrainHandsError('expired', 'venció');
    assert.equal(isBrainHandsError(error), true);
    assert.equal(isBrainHandsError(error, 'expired'), true);
    assert.equal(isBrainHandsError(error, 'conflict'), false);
    assert.equal(isBrainHandsError(new Error('otro')), false);
  });

  it('asBrainHandsError conserva errores tipados y nunca filtra el mensaje ajeno', () => {
    const typed = new BrainHandsError('not_found', 'no está');
    assert.equal(asBrainHandsError(typed, 'provider_failed', 'otro'), typed);

    const secret = 'sk-llave-super-secreta';
    const wrapped = asBrainHandsError(new Error(secret), 'provider_failed', 'fallo al contactar');
    assert.equal(wrapped.code, 'provider_failed');
    assert.equal(wrapped.message, 'fallo al contactar');
    assert.ok(!wrapped.message.includes(secret));
    assert.ok(wrapped.cause instanceof Error);
  });

  it('invalidArgument lanza en lugar de devolver false', () => {
    assert.throws(
      () => invalidArgument('valor no válido', { field: 1 }),
      (error: unknown) => isBrainHandsError(error, 'invalid_argument'),
    );
  });
});
