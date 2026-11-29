import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManualClockSource } from '../../sprite-runtime/src/testing.ts';
import { createSleepCycle } from '../src/sleep-cycle.ts';

// Reproduce lo medido en anfitrion-1: el proceso deja de correr 137 s, pero el
// reloj monotónico avanza igual que el de pared. Solo el hueco entre latidos
// delata la suspensión.
function suspendLikeASprite(clock: ManualClockSource, ms: number) {
  clock.wallMsValue += ms;
  clock.monotonicNsValue += BigInt(ms) * 1_000_000n;
}

function manualHeartbeat() {
  let beat: (() => void) | undefined;
  return {
    heartbeat: (fn: () => void) => { beat = fn; return () => { beat = undefined; }; },
    tick: () => beat?.(),
  };
}

test('una suspensión con relojes alineados se detecta por el hueco entre latidos', () => {
  const clock = new ManualClockSource();
  const hb = manualHeartbeat();
  const cycle = createSleepCycle({ source: clock, heartbeat: hb.heartbeat });
  for (let i = 0; i < 3; i += 1) { suspendLikeASprite(clock, 1_000); hb.tick(); }
  assert.equal(cycle.needsConsolidation(), false);
  suspendLikeASprite(clock, 137_486);
  hb.tick();
  assert.equal(cycle.needsConsolidation(), true);
  cycle.complete('consolidado');
  suspendLikeASprite(clock, 1_000);
  hb.tick();
  assert.equal(cycle.needsConsolidation(), false, 'una sola consolidación por suspensión');
});

test('la petición que despierta al Sprite detecta la pausa aunque el latido no haya corrido', () => {
  const clock = new ManualClockSource();
  const hb = manualHeartbeat();
  const cycle = createSleepCycle({ source: clock, heartbeat: hb.heartbeat });
  suspendLikeASprite(clock, 60_000);
  assert.equal(cycle.needsConsolidation(), true);
});

test('sin latido inyectado ni reloj del sistema, el ciclo no arranca temporizadores', () => {
  const clock = new ManualClockSource();
  const cycle = createSleepCycle({ source: clock });
  suspendLikeASprite(clock, 60_000);
  assert.equal(cycle.needsConsolidation(), false, 'sin latido, una pausa con relojes alineados no es visible');
  cycle.stop();
});
