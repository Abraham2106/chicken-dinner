import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTEXT_METER_ERROR_CODES, ContextMeterError, isContextMeterError } from '../src/errors.ts';

test('los códigos de error son estables y están completos', () => {
  assert.deepEqual(CONTEXT_METER_ERROR_CODES, [
    'invalid_option',
    'invalid_usage',
    'invalid_measurement',
    'invalid_price',
    'missing_price',
    'not_found',
    'measurement_failed',
    'sink_failed',
  ]);
});

test('ContextMeterError guarda código, nombre y causa', () => {
  const cause = new Error('origen');
  const error = new ContextMeterError('missing_price', 'sin precio', { cause });
  assert.equal(error.name, 'ContextMeterError');
  assert.equal(error.code, 'missing_price');
  assert.equal(error.message, 'sin precio');
  assert.equal(error.cause, cause);
  assert.ok(error instanceof Error);
});

test('isContextMeterError filtra por código sin leer mensajes', () => {
  const error = new ContextMeterError('invalid_price', 'cualquier cosa');
  assert.equal(isContextMeterError(error), true);
  assert.equal(isContextMeterError(error, 'invalid_price'), true);
  assert.equal(isContextMeterError(error, 'missing_price'), false);
  assert.equal(isContextMeterError(new Error('invalid_price'), 'invalid_price'), false);
});
