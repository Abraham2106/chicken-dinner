import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as api from '../src/index.ts';

describe('API pública', () => {
  it('expone los dos providers, los fakes y el contrato de ejecución', () => {
    const functions = [
      'BrainHandsError',
      'HomeSprite',
      'HandsRunner',
      'withHands',
      'MemoryMachineProvider',
      'HttpMachineProvider',
      'createControlPlaneHandler',
      'fetchRequester',
      'createMemoryAuditSink',
      'prepareCode',
      'isBrainHandsError',
      'validateFilePath',
      'validateExecRequest',
    ] as const;
    for (const name of functions) {
      assert.equal(typeof api[name], 'function', `${name} debe estar exportado`);
    }
    assert.equal(typeof api.systemClock.nowMs, 'function');
    assert.equal(api.MIN_TTL_MS, 1_000);
    assert.ok(api.MAX_TTL_MS > api.MIN_TTL_MS);
    assert.equal(api.DEFAULT_HOME_NAME, 'casa');
  });
});
