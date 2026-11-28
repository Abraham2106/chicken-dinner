// Los errores tipados son la única forma de fallar: nunca un booleano, una
// cadena vacía ni una lista vacía.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEARNING_LOOP_ERROR_CODES,
  LearningLoopError,
  asLearningLoopError,
  isLearningLoopError,
} from '../src/index.ts';

describe('errores tipados', () => {
  it('expone una lista cerrada y estable de códigos', () => {
    assert.deepEqual([...LEARNING_LOOP_ERROR_CODES], [
      'invalid_option',
      'invalid_card',
      'invalid_attempt',
      'invalid_clock',
      'invalid_evaluator_result',
      'duplicate_card',
      'card_not_found',
      'recall_required',
      'evaluation_failed',
      'storage_failed',
    ]);
  });

  it('LearningLoopError conserva nombre, código y causa', () => {
    const cause = new Error('origen');
    const error = new LearningLoopError('recall_required', 'sin evocación', { cause });
    assert.equal(error.name, 'LearningLoopError');
    assert.equal(error.code, 'recall_required');
    assert.equal(error.message, 'sin evocación');
    assert.equal(error.cause, cause);
    assert.ok(error instanceof Error);
  });

  it('isLearningLoopError filtra por código opcional', () => {
    const error = new LearningLoopError('card_not_found', 'no está');
    assert.equal(isLearningLoopError(error), true);
    assert.equal(isLearningLoopError(error, 'card_not_found'), true);
    assert.equal(isLearningLoopError(error, 'duplicate_card'), false);
    assert.equal(isLearningLoopError(new Error('otra')), false);
  });

  it('asLearningLoopError preserva errores tipados y opacifica los ajenos', () => {
    const typed = new LearningLoopError('evaluation_failed', 'ya tipado');
    assert.equal(asLearningLoopError(typed, 'storage_failed', 'otro'), typed);
    const cause = new Error('secreto del transporte');
    const wrapped = asLearningLoopError(cause, 'storage_failed', 'fallo al guardar');
    assert.equal(wrapped.code, 'storage_failed');
    assert.equal(wrapped.message, 'fallo al guardar');
    assert.equal(wrapped.cause, cause);
    assert.ok(!wrapped.message.includes('secreto'));
  });
});
