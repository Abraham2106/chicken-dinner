import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_HOME_STATE_PATH, HomeSprite, MAX_HOME_VALUE_BYTES } from '../src/home.ts';
import { isBrainHandsError } from '../src/errors.ts';
import { MemoryMachineProvider } from '../src/memory.ts';
import { createManualClock } from '../src/testing.ts';

function harness() {
  const clock = createManualClock();
  const provider = new MemoryMachineProvider({ clock });
  return { clock, provider };
}

describe('casa durable', () => {
  it('crea una sola casa y persiste clave/valor en el estado', async () => {
    const { clock, provider } = harness();
    const home = new HomeSprite({ provider, clock });
    const machine = await home.ensure();
    const again = await home.ensure();
    assert.equal(again.id, machine.id);
    assert.equal(machine.role, 'home');
    assert.equal(machine.expiresAtMs, null);

    await home.set('modelo', 'claude');
    assert.equal(await home.get('modelo'), 'claude');
    assert.equal(await home.has('modelo'), true);
    assert.deepEqual(await home.keys(), ['modelo']);
    await home.delete('modelo');
    assert.equal(await home.has('modelo'), false);
    assert.deepEqual(await home.keys(), []);
    assert.equal((await provider.list({ role: 'home' })).length, 1);
  });

  it('otra instancia lee el mismo estado del disco persistente', async () => {
    const { clock, provider } = harness();
    const first = new HomeSprite({ provider, clock });
    await first.set('proyecto', 'hacksgiving');
    clock.advance(10_000);
    await first.set('revision', '2');

    const second = new HomeSprite({ provider, clock });
    assert.equal(await second.get('proyecto'), 'hacksgiving');
    assert.equal(await second.get('revision'), '2');
    const snapshot = await second.snapshot();
    assert.equal(snapshot.updatedAtMs, clock.nowMs());
    assert.equal(snapshot.version, 1);
  });

  it('un archivo de estado ausente es estado nuevo, no un error', async () => {
    const { clock, provider } = harness();
    const home = new HomeSprite({ provider, clock });
    const snapshot = await home.snapshot();
    assert.deepEqual(snapshot.entries, {});
    assert.deepEqual(await home.keys(), []);
  });

  it('un estado corrupto lanza state_corrupt en lugar de lista vacía', async () => {
    const { clock, provider } = harness();
    const home = new HomeSprite({ provider, clock });
    const machine = await home.ensure();
    await provider.writeFiles(machine.id, [{ path: DEFAULT_HOME_STATE_PATH, content: '{ roto' }]);
    await assert.rejects(
      () => home.snapshot(),
      (error: unknown) => isBrainHandsError(error, 'state_corrupt'),
    );

    await provider.writeFiles(machine.id, [{
      path: DEFAULT_HOME_STATE_PATH,
      content: JSON.stringify({ version: 99, name: 'casa', updatedAtMs: 1, entries: {} }),
    }]);
    await assert.rejects(
      () => new HomeSprite({ provider, clock }).snapshot(),
      (error: unknown) => isBrainHandsError(error, 'state_corrupt'),
    );
  });

  it('la casa no se quema ni con el reloj muy adelantado', async () => {
    const { clock, provider } = harness();
    const home = new HomeSprite({ provider, clock });
    const machine = await home.ensure();
    clock.advance(3_600_000 * 10);
    assert.equal((await provider.get(machine.id)).state, 'running');
    assert.equal((await provider.reapExpired()).length, 0);
    await assert.rejects(
      () => provider.destroy(machine.id),
      (error: unknown) => isBrainHandsError(error, 'conflict'),
    );
    assert.equal((await home.ensure()).id, machine.id);
  });

  it('casas distintas son independientes', async () => {
    const { clock, provider } = harness();
    const casa = new HomeSprite({ provider, clock, name: 'casa' });
    const oficina = new HomeSprite({ provider, clock, name: 'oficina' });
    await casa.set('owner', 'casa');
    await oficina.set('owner', 'oficina');
    assert.equal(await casa.get('owner'), 'casa');
    assert.equal(await oficina.get('owner'), 'oficina');
    assert.equal((await provider.list({ role: 'home' })).length, 2);
  });

  it('valida claves, valores y ausencia de clave', async () => {
    const { clock, provider } = harness();
    const home = new HomeSprite({ provider, clock });
    await assert.rejects(() => home.set('../secreto', 'x'), (e: unknown) => isBrainHandsError(e, 'invalid_argument'));
    await assert.rejects(() => home.set('k', 'x'.repeat(MAX_HOME_VALUE_BYTES + 1)), (e: unknown) => isBrainHandsError(e, 'invalid_argument'));
    await assert.rejects(() => home.get('no-existe'), (e: unknown) => isBrainHandsError(e, 'not_found'));
    await assert.rejects(() => home.delete('no-existe'), (e: unknown) => isBrainHandsError(e, 'not_found'));
  });
});
