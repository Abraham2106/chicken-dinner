import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SleepDetector, compareSnapshots, sampleClock } from '../src/clock.ts';
import { createManualClockSource } from '../src/testing.ts';

describe('detector de sueño', () => {
  it('no reporta nada si reloj y monotónico avanzan juntos', () => {
    const clock = createManualClockSource();
    const before = sampleClock(clock);
    clock.advanceBoth(60_000);
    const after = sampleClock(clock);
    assert.equal(compareSnapshots(before, after), null);
  });

  it('detecta congelamiento: el reloj de pared avanza y el monotónico no', () => {
    const clock = createManualClockSource();
    const before = sampleClock(clock);
    clock.sleep(300_000);
    const evidence = compareSnapshots(before, sampleClock(clock));
    assert.ok(evidence !== null);
    assert.equal(evidence.reason, 'clock_travel');
    assert.equal(evidence.wallDeltaMs, 300_000);
    assert.equal(evidence.monotonicDeltaMs, 0);
    assert.equal(evidence.wallAheadMs, 300_000);
  });

  it('detecta reinicio del container por boot_id y PID 1', () => {
    const clock = createManualClockSource();
    const before = sampleClock(clock);
    clock.reboot();
    const evidence = compareSnapshots(before, sampleClock(clock));
    assert.ok(evidence !== null);
    assert.equal(evidence.bootIdChanged, true);
    assert.equal(evidence.pid1StartChanged, true);
    assert.equal(evidence.reason, 'both');
  });

  it('ignora saltos por debajo del umbral', () => {
    const clock = createManualClockSource();
    const before = sampleClock(clock);
    clock.sleep(1_000);
    assert.equal(compareSnapshots(before, sampleClock(clock), 2_000), null);
  });

  it('la primera muestra es solo línea base', () => {
    const clock = createManualClockSource();
    const detector = new SleepDetector({ source: clock });
    assert.equal(detector.sample(), null);
    clock.sleep(120_000);
    const evidence = detector.sample();
    assert.ok(evidence !== null);
    assert.equal(evidence.reason, 'clock_travel');
    assert.deepEqual(detector.baseline, sampleClock(clock));
  });

  it('rechaza umbrales inválidos', () => {
    const clock = createManualClockSource();
    const a = sampleClock(clock);
    assert.throws(() => compareSnapshots(a, a, -1), /thresholdMs/);
  });
});
