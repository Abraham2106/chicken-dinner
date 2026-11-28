import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SleepGateError, WakeGate, WAKE_QUESTION } from '../src/wake.ts';
import { SleepDetector } from '../src/clock.ts';
import { isRuntimeError } from '../src/errors.ts';
import { createManualClockSource } from '../src/testing.ts';

describe('puerta de despertar', () => {
  it('permite actuar mientras no hubo sueño', () => {
    const clock = createManualClockSource();
    const gate = new WakeGate({ detector: new SleepDetector({ source: clock }) });
    gate.check();
    clock.advanceBoth(5_000);
    assert.deepEqual(gate.check(), { allowed: true, reason: 'continuous', question: null, evidence: null });
    assert.equal(gate.pendingQuestion, null);
  });

  it('bloquea y exige la pregunta después de dormir', () => {
    const clock = createManualClockSource();
    const gate = new WakeGate({ detector: new SleepDetector({ source: clock }) });
    gate.check();
    clock.sleep(600_000);
    const decision = gate.check();
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, 'woke');
    assert.equal(decision.question, WAKE_QUESTION);
    assert.equal(gate.pendingQuestion, WAKE_QUESTION);
    assert.throws(
      () => gate.requireClear(),
      (error: unknown) => error instanceof SleepGateError && error.question === WAKE_QUESTION,
    );
  });

  it('no acepta una reconciliación vacía', () => {
    const clock = createManualClockSource();
    const gate = new WakeGate({ detector: new SleepDetector({ source: clock }) });
    gate.check();
    clock.sleep(600_000);
    gate.check();
    assert.throws(() => gate.reconcile([]), (error: unknown) => isRuntimeError(error, 'invalid_argument'));
    assert.throws(() => gate.reconcile(['   ']), (error: unknown) => isRuntimeError(error, 'invalid_argument'));
    assert.equal(gate.pendingQuestion, WAKE_QUESTION);
  });

  it('reanuda la acción solo después de responder', () => {
    const clock = createManualClockSource();
    const gate = new WakeGate({ detector: new SleepDetector({ source: clock }) });
    gate.check();
    clock.sleep(600_000);
    assert.throws(
      () => gate.requireClear(),
      (error: unknown) => error instanceof SleepGateError && error.question === WAKE_QUESTION,
    );
    const answer = gate.reconcile(['cambió el checkpoint', 'venció un token']);
    assert.equal(answer.question, WAKE_QUESTION);
    assert.deepEqual(answer.findings, ['cambió el checkpoint', 'venció un token']);
    assert.doesNotThrow(() => gate.requireClear());
    assert.equal(gate.check().allowed, true);
  });

  it('un nuevo sueño vuelve a bloquear', () => {
    const clock = createManualClockSource();
    const gate = new WakeGate({ detector: new SleepDetector({ source: clock }) });
    gate.check();
    clock.sleep(600_000);
    gate.check();
    gate.reconcile(['nada relevante']);
    gate.check();
    clock.sleep(600_000);
    const decision = gate.check();
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, 'woke');
    gate.reset();
    assert.equal(gate.check().allowed, true);
  });
});
