import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAlertRecorder, createFakeCacheProbe, createManualClock } from '../src/testing.ts';
import type { CacheMeasurement, WindowAlert } from '../src/types.ts';

const WHEN = '2026-11-27T00:00:00.000Z';
const MEASUREMENT: CacheMeasurement = {
  source: 'sonda-real',
  reads: 12,
  writes: 3,
  at: WHEN,
};

test('createManualClock avanza y fija la hora sin I/O', () => {
  const clock = createManualClock();
  assert.equal(clock.now(), WHEN);
  clock.advance(60_000);
  assert.equal(clock.now(), '2026-11-27T00:01:00.000Z');
  clock.set('2026-11-28T00:00:00.000Z');
  assert.equal(clock.now(), '2026-11-28T00:00:00.000Z');
  assert.throws(() => clock.advance(Number.NaN), RangeError);
  assert.throws(
    () => clock.set('fecha-invalida'),
    (error: unknown) => (error as Error).name === 'ContextMeterError',
  );
});

function probeInput() {
  return { runId: 'run-1', provider: 'p', model: 'm', now: WHEN };
}

test('createFakeCacheProbe consume muestras cargadas y devuelve null al agotarlas', () => {
  const probe = createFakeCacheProbe([MEASUREMENT]);
  assert.equal(probe.pending, 1);
  assert.deepEqual(probe.measure(probeInput()), MEASUREMENT);
  assert.equal(probe.pending, 0);
  assert.equal(probe.measure(probeInput()), null);
  assert.equal(probe.inputs.length, 2);
  assert.equal(probe.inputs[0]?.runId, 'run-1');
});

test('createFakeCacheProbe valida lo que se carga en lugar de inventar mediciones', () => {
  const probe = createFakeCacheProbe();
  assert.throws(
    () => probe.enqueue({ source: '', reads: 1, writes: 0, at: WHEN }),
    (error: unknown) => (error as Error).name === 'ContextMeterError',
  );
  assert.equal(probe.pending, 0);
});

test('createAlertRecorder guarda copias de las alertas emitidas', () => {
  const recorder = createAlertRecorder();
  const alert: WindowAlert = {
    runId: 'run-1',
    at: WHEN,
    usedTokens: 40,
    windowTokens: 100,
    ratio: 0.4,
    percent: 40,
    threshold: 0.4,
  };
  recorder.emit(alert);
  assert.deepEqual(recorder.alerts, [alert]);
  const mutable = recorder.alerts[0] as WindowAlert;
  assert.notEqual(mutable, alert);
});
