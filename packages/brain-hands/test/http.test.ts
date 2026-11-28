import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { isBrainHandsError } from '../src/errors.ts';
import { createControlPlaneHandler, fetchRequester, HttpMachineProvider, type HttpRequester } from '../src/http.ts';
import { MemoryMachineProvider } from '../src/memory.ts';
import { createFakeControlPlaneServer, createManualClock, type FakeControlPlane } from '../src/testing.ts';

const servers: FakeControlPlane[] = [];

after(async () => {
  for (const server of servers) await server.close();
});

describe('adapter HTTP', () => {
  it('fetch real contra el servidor falso completa el ciclo casa/manos', async () => {
    const clock = createManualClock();
    const control = await createFakeControlPlaneServer({
      clock,
      execHandler: () => ({ exitCode: 0, stdout: '', stderr: '' }),
    });
    servers.push(control);
    const provider = new HttpMachineProvider(fetchRequester(control.baseUrl));

    const home = await provider.create({ name: 'casa', role: 'home' });
    await provider.writeFiles(home.id, [{ path: '/.sprite/brain-hands/state.json', content: '{"version":1}' }]);
    assert.equal(await provider.readFile(home.id, '/.sprite/brain-hands/state.json'), '{"version":1}');
    const hands = await provider.create({ name: 'manos-http', role: 'hands', ttlMs: 2_000 });
    const result = await provider.exec(hands.id, { argv: ['node', 'agent.js'] });
    assert.equal(result.exitCode, 0);
    assert.equal((await provider.list({ role: 'home' })).length, 1);
    await provider.destroy(hands.id);
    assert.equal((await provider.get(hands.id)).state, 'destroyed');
    clock.advance(2_000);
    assert.deepEqual(await provider.reapExpired(), []);

    // El servidor guarda solo método/ruta/estado: nunca el cuerpo con secretos.
    const serialized = JSON.stringify(control.requests);
    assert.ok(!serialized.includes('version'));
    assert.ok(control.requests.every((entry) => Object.keys(entry).length === 3));
  });

  it('no propaga mensajes remotos ni disfraza errores como listas vacías', async () => {
    const badJson = new HttpMachineProvider(async () => ({ status: 200, body: 'no-es-json' }));
    await assert.rejects(() => badJson.list(), (error: unknown) => isBrainHandsError(error, 'protocol'));

    const remoteSecret = 'sk-no-debe-aparecer';
    const remoteError = new HttpMachineProvider(async () => ({
      status: 503,
      body: JSON.stringify({ error: { code: 'provider_failed', message: remoteSecret } }),
    }));
    await assert.rejects(
      () => remoteError.get('x'),
      (error: unknown) => {
        if (!isBrainHandsError(error, 'provider_failed')) return false;
        assert.ok(!error.message.includes(remoteSecret));
        return true;
      },
    );

    const transportError = new HttpMachineProvider(async () => { throw new Error('boom'); });
    await assert.rejects(() => transportError.get('x'), (error: unknown) => isBrainHandsError(error, 'provider_failed'));

    const badStatus = new HttpMachineProvider(async () => ({ status: 700, body: '' }));
    await assert.rejects(() => badStatus.list(), (error: unknown) => isBrainHandsError(error, 'protocol'));

    const badEnvelope = new HttpMachineProvider(async () => ({ status: 404, body: 'no-es-json' }));
    await assert.rejects(() => badEnvelope.get('x'), (error: unknown) => isBrainHandsError(error, 'not_found'));

    const badList = new HttpMachineProvider(async () => ({ status: 200, body: '{"otro":[]}' }));
    await assert.rejects(() => badList.list(), (error: unknown) => isBrainHandsError(error, 'protocol'));
  });

  it('el manejador traduce errores a sobres con código y estado', async () => {
    const handler = createControlPlaneHandler(new MemoryMachineProvider({
      clock: createManualClock(),
      execHandler: () => ({ exitCode: 0, stdout: '', stderr: '' }),
    }));
    const missing = await handler({ method: 'GET', path: '/v1/machines/no-existe' });
    assert.equal(missing.status, 404);
    assert.deepEqual(JSON.parse(missing.body), {
      error: { code: 'not_found', message: 'máquina no encontrada' },
    });

    const badRole = await handler({ method: 'GET', path: '/v1/machines?role=otro' });
    assert.equal(badRole.status, 400);
    const unknown = await handler({ method: 'GET', path: '/v1/desconocido' });
    assert.equal(unknown.status, 404);
    const badBody = await handler({ method: 'POST', path: '/v1/machines', body: '{' });
    assert.equal(badBody.status, 400);
  });

  it('usa códigos de estado explícitos para crear, ejecutar y destruir', async () => {
    const handler = createControlPlaneHandler(new MemoryMachineProvider({
      clock: createManualClock(),
      execHandler: () => ({ exitCode: 0, stdout: '', stderr: '' }),
    }));
    const created = await handler({ method: 'POST', path: '/v1/machines', body: JSON.stringify({ name: 'manos-estado', role: 'hands', ttlMs: 5_000 }) });
    assert.equal(created.status, 201);
    const machine = JSON.parse(created.body) as { id: string };
    const executed = await handler({ method: 'POST', path: `/v1/machines/${machine.id}/exec`, body: JSON.stringify({ argv: ['node'] }) });
    assert.equal(executed.status, 200);
    const destroyed = await handler({ method: 'DELETE', path: `/v1/machines/${machine.id}` });
    assert.equal(destroyed.status, 204);
    assert.equal(destroyed.body, '');
  });

  it('un requester que devuelve cuerpos raros no se convierte en éxito', async () => {
    const requester: HttpRequester = async () => ({ status: 200, body: 'null' });
    const provider = new HttpMachineProvider(requester);
    await assert.rejects(() => provider.list(), (error: unknown) => isBrainHandsError(error, 'protocol'));
    await assert.rejects(() => provider.create({ name: 'casa', role: 'home' }), (error: unknown) => isBrainHandsError(error, 'protocol'));
  });
});
