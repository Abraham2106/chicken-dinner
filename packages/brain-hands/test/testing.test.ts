import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { isBrainHandsError } from '../src/errors.ts';
import { MemoryMachineProvider } from '../src/memory.ts';
import { createFakeControlPlaneServer, createManualClock, RecordingMachineProvider, systemClock, type FakeControlPlane } from '../src/testing.ts';

describe('fakes de prueba', () => {
  it('el reloj manual avanza y valida sin dormir', () => {
    const clock = createManualClock(100);
    assert.equal(clock.nowMs(), 100);
    clock.advance(25);
    assert.equal(clock.nowMs(), 125);
    clock.set(500);
    assert.equal(clock.nowMs(), 500);
    assert.throws(() => clock.advance(-1), (error: unknown) => isBrainHandsError(error, 'invalid_argument'));
    assert.throws(() => clock.set(1.5), (error: unknown) => isBrainHandsError(error, 'invalid_argument'));
    assert.ok(Math.abs(systemClock.nowMs() - Date.now()) < 5_000);
  });

  it('el proveedor de registro guarda llamadas seguras e inyecta fallos', async () => {
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({ clock: createManualClock() }));
    const hands = await provider.create({ name: 'manos-registro', role: 'hands', ttlMs: 5_000 });
    await provider.readFile(hands.id, '/workspace/agent.js').catch(() => undefined);
    provider.failNext('destroy');
    await assert.rejects(
      () => provider.destroy(hands.id),
      (error: unknown) => isBrainHandsError(error, 'provider_failed'),
    );
    assert.deepEqual(provider.calls.map((call) => call.method), ['create', 'readFile', 'destroy']);
    assert.equal(provider.calls[0]?.id, undefined);
    assert.equal(provider.calls[1]?.id, hands.id);
    const serialized = JSON.stringify(provider.calls);
    assert.ok(!serialized.includes('agent.js'));
  });

  it('el control plane falso expone su proveedor y se cierra', async () => {
    const control: FakeControlPlane = await createFakeControlPlaneServer({ clock: createManualClock() });
    try {
      assert.match(control.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
      const machine = await control.provider.create({ name: 'casa-falsa', role: 'home' });
      assert.equal(machine.role, 'home');
      assert.equal(control.requests.length, 0);
    } finally {
      await control.close();
    }
  });
});
