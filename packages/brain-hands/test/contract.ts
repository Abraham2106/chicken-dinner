// Suite de contrato del puerto MachineProvider. La ejecuta tanto el adapter
// en memoria como el adapter HTTP contra el servidor falso, sin duplicar tests.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isBrainHandsError, type BrainHandsErrorCode } from '../src/errors.ts';
import type { MachineProvider } from '../src/port.ts';
import type { ManualClock } from '../src/testing.ts';

export interface ContractHarness {
  readonly provider: MachineProvider;
  readonly clock: ManualClock;
}

export type ContractFactory = () => ContractHarness | Promise<ContractHarness>;

function rejectsWithCode(promise: () => Promise<unknown>, code: BrainHandsErrorCode): Promise<void> {
  return assert.rejects(promise, (error: unknown) => isBrainHandsError(error, code));
}

export function runProviderContract(label: string, factory: ContractFactory): void {
  describe(`contrato MachineProvider: ${label}`, () => {
    it('crea casa durable y manos con TTL', async () => {
      const { provider, clock } = await factory();
      const start = clock.nowMs();
      const home = await provider.create({ name: 'casa', role: 'home' });
      const hands = await provider.create({ name: 'manos-uno', role: 'hands', ttlMs: 5_000 });
      assert.equal(home.role, 'home');
      assert.equal(home.expiresAtMs, null);
      assert.equal(hands.role, 'hands');
      assert.equal(hands.expiresAtMs, start + 5_000);
      assert.notEqual(home.id, hands.id);
    });

    it('rechaza nombres, roles y TTL inválidos', async () => {
      const { provider } = await factory();
      await rejectsWithCode(() => provider.create({ name: 'Mala', role: 'hands', ttlMs: 1_000 }), 'invalid_argument');
      await rejectsWithCode(() => provider.create({ name: 'manos-sin-ttl', role: 'hands' }), 'invalid_argument');
      await rejectsWithCode(() => provider.create({ name: 'casa-con-ttl', role: 'home', ttlMs: 1_000 }), 'invalid_argument');
      await rejectsWithCode(() => provider.create({ name: 'manos-cortas', role: 'hands', ttlMs: 999 }), 'invalid_argument');
    });

    it('get nunca devuelve null: ausencia es error tipado', async () => {
      const { provider } = await factory();
      await rejectsWithCode(() => provider.get('no-existe'), 'not_found');
      const hands = await provider.create({ name: 'manos-get', role: 'hands', ttlMs: 5_000 });
      await provider.destroy(hands.id);
      const after = await provider.get(hands.id);
      assert.equal(after.state, 'destroyed');
    });

    it('list filtra y solo devuelve vacío ante una consulta correcta', async () => {
      const { provider } = await factory();
      await provider.create({ name: 'casa', role: 'home' });
      await provider.create({ name: 'manos-list', role: 'hands', ttlMs: 5_000 });
      assert.equal((await provider.list({ role: 'home' })).length, 1);
      assert.equal((await provider.list({ role: 'hands', name: 'manos-list' })).length, 1);
      assert.deepEqual(await provider.list({ name: 'no-hay' }), []);
    });

    it('escribe y lee archivos; rutas y contenido se validan', async () => {
      const { provider } = await factory();
      const hands = await provider.create({ name: 'manos-archivos', role: 'hands', ttlMs: 5_000 });
      await provider.writeFiles(hands.id, [{ path: '/workspace/agent.js', content: 'const x = 1;' }]);
      assert.equal(await provider.readFile(hands.id, '/workspace/agent.js'), 'const x = 1;');
      await rejectsWithCode(() => provider.readFile(hands.id, '/workspace/no.js'), 'not_found');
      await rejectsWithCode(
        () => provider.writeFiles(hands.id, [{ path: '/workspace/../secreto', content: 'x' }]),
        'invalid_argument',
      );
      await rejectsWithCode(() => provider.writeFiles(hands.id, []), 'invalid_argument');
    });

    it('exec devuelve resultado y distingue salida de proceso de error de API', async () => {
      const { provider } = await factory();
      const hands = await provider.create({ name: 'manos-exec', role: 'hands', ttlMs: 10_000 });
      const ok = await provider.exec(hands.id, { argv: ['node', 'agent.js'], timeoutMs: 1_000 });
      assert.equal(ok.exitCode, 0);
      assert.equal(ok.stdout, 'ok');
      const failed = await provider.exec(hands.id, { argv: ['fail'] });
      assert.equal(failed.exitCode, 1);
      assert.equal(failed.stderr, 'boom');
    });

    it('exec aplica timeout con el reloj inyectado', async () => {
      const { provider } = await factory();
      const hands = await provider.create({ name: 'manos-lentas', role: 'hands', ttlMs: 10_000 });
      await rejectsWithCode(() => provider.exec(hands.id, { argv: ['slow'], timeoutMs: 10 }), 'timeout');
      await rejectsWithCode(() => provider.exec(hands.id, { argv: [] }), 'invalid_argument');
    });

    it('una mano vencida lanza expired y queda destruida', async () => {
      const { provider, clock } = await factory();
      const hands = await provider.create({ name: 'manos-vencidas', role: 'hands', ttlMs: 1_000 });
      clock.advance(1_000);
      await rejectsWithCode(() => provider.exec(hands.id, { argv: ['node'] }), 'expired');
      assert.equal((await provider.get(hands.id)).state, 'destroyed');
    });

    it('destroy aplica a manos, nunca a la casa, y es idempotente', async () => {
      const { provider } = await factory();
      const home = await provider.create({ name: 'casa', role: 'home' });
      const hands = await provider.create({ name: 'manos-destroy', role: 'hands', ttlMs: 5_000 });
      await rejectsWithCode(() => provider.destroy(home.id), 'conflict');
      assert.equal((await provider.get(home.id)).state, 'running');
      await provider.destroy(hands.id);
      await provider.destroy(hands.id);
      assert.equal((await provider.get(hands.id)).state, 'destroyed');
    });

    it('reapExpired destruye manos vencidas una sola vez', async () => {
      const { provider, clock } = await factory();
      const hands = await provider.create({ name: 'manos-reap', role: 'hands', ttlMs: 1_000 });
      clock.advance(1_000);
      const first = await provider.reapExpired();
      assert.ok(first.includes(hands.id));
      const second = await provider.reapExpired();
      assert.ok(!second.includes(hands.id));
    });

    it('valida cwd y env sin registrar sus valores', async () => {
      const { provider } = await factory();
      const hands = await provider.create({ name: 'manos-env', role: 'hands', ttlMs: 5_000 });
      await rejectsWithCode(() => provider.exec(hands.id, { argv: ['node'], cwd: '/../x' }), 'invalid_argument');
      await rejectsWithCode(() => provider.exec(hands.id, { argv: ['node'], env: { 'bad-key': 'x' } }), 'invalid_argument');
      await rejectsWithCode(() => provider.exec(hands.id, { argv: ['node'], timeoutMs: 0 }), 'invalid_argument');
    });
  });
}
