import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryAuditSink, type AuditEvent } from '../src/audit.ts';
import { prepareCode } from '../src/code.ts';
import { BrainHandsError, isBrainHandsError } from '../src/errors.ts';
import { HandsRunner, withHands } from '../src/hands.ts';
import { MemoryMachineProvider, type ExecHandler } from '../src/memory.ts';
import { RecordingMachineProvider, createManualClock } from '../src/testing.ts';

function sequentialIds(prefix = 'run'): () => string {
  let counter = 0;
  return () => `${prefix}-${++counter}`;
}

function eventTypes(events: readonly AuditEvent[]): string[] {
  return events.map((event) => event.type);
}

describe('manos desechables', () => {
  it('ejecuta el código escrito por el modelo y destruye la mano al terminar', async () => {
    const clock = createManualClock();
    const written: string[] = [];
    const holder: { provider?: MemoryMachineProvider } = {};
    const execHandler: ExecHandler = async (id, request) => {
      const path = request.argv[request.argv.length - 1] as string;
      const memory = holder.provider;
      if (memory === undefined) throw new BrainHandsError('provider_failed', 'proveedor no inicializado');
      written.push(await memory.readFile(id, path));
      return { exitCode: 0, stdout: 'listo', stderr: '' };
    };
    const provider = new MemoryMachineProvider({ clock, execHandler });
    holder.provider = provider;
    const audit = createMemoryAuditSink();
    const runner = new HandsRunner({ provider, clock, audit: audit.sink, idFactory: sequentialIds() });
    const secretSource = "const API_KEY = 'sk-secreto-del-modelo';";

    const result = await runner.run({ code: { source: secretSource }, ttlMs: 5_000 });

    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'listo');
    assert.deepEqual(written, [secretSource]);
    assert.equal((await provider.get(result.machineId)).state, 'destroyed');
    assert.equal(provider.stats(result.machineId).execCount, 1);
    assert.ok(provider.stats(result.machineId).files.includes('/workspace/agent.js'));
    assert.ok(result.destroyedAtMs >= clock.nowMs());
    assert.deepEqual(eventTypes(audit.events), ['hands_created', 'hands_executed', 'hands_destroyed']);
    assert.ok(!JSON.stringify(audit.events).includes('sk-secreto-del-modelo'));
  });

  it('un código que falla también se destruye', async () => {
    const clock = createManualClock();
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({
      clock,
      execHandler: () => ({ exitCode: 3, stdout: '', stderr: 'boom' }),
    }));
    const audit = createMemoryAuditSink();
    const runner = new HandsRunner({ provider, clock, audit: audit.sink, idFactory: sequentialIds() });

    await assert.rejects(
      () => runner.run({ code: { source: 'process.exit(3)' } }),
      (error: unknown) => isBrainHandsError(error, 'exec_failed'),
    );
    assert.equal(provider.calls.filter((call) => call.method === 'destroy').length, 1);
    assert.ok(eventTypes(audit.events).includes('hands_destroyed'));
    assert.ok(!JSON.stringify(audit.events).includes('boom'));
  });

  it('un error de exec se propaga con su código y la mano se destruye', async () => {
    const clock = createManualClock();
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({
      clock,
      execHandler: () => { throw new BrainHandsError('timeout', 'se acabó el tiempo'); },
    }));
    const runner = new HandsRunner({ provider, clock, idFactory: sequentialIds() });
    await assert.rejects(
      () => runner.run({ code: { source: 'x' } }),
      (error: unknown) => isBrainHandsError(error, 'timeout'),
    );
    assert.equal(provider.calls.filter((call) => call.method === 'destroy').length, 1);
  });

  it('si la mano venció antes de ejecutar, no se escribe ni se ejecuta, pero se destruye', async () => {
    const clock = createManualClock();
    const memory = new MemoryMachineProvider({ clock, execHandler: () => ({ exitCode: 0, stdout: '', stderr: '' }) });
    const provider = new RecordingMachineProvider(memory, {
      afterCall: (method) => { if (method === 'create') clock.advance(1_000); },
    });
    const runner = new HandsRunner({ provider, clock, idFactory: sequentialIds() });

    await assert.rejects(
      () => runner.run({ code: { source: 'x' }, ttlMs: 1_000 }),
      (error: unknown) => isBrainHandsError(error, 'expired'),
    );
    assert.deepEqual(provider.calls.map((call) => call.method), ['create', 'destroy']);
  });

  it('un fallo de teardown se informa, sin ocultar el error del trabajo', async () => {
    const clock = createManualClock();
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({
      clock,
      execHandler: () => ({ exitCode: 0, stdout: '', stderr: '' }),
    }));
    provider.failNext('destroy');
    const audit = createMemoryAuditSink();
    const runner = new HandsRunner({ provider, clock, audit: audit.sink, idFactory: sequentialIds() });

    await assert.rejects(
      () => runner.run({ code: { source: 'x' } }),
      (error: unknown) => {
        if (!isBrainHandsError(error, 'teardown_failed')) return false;
        assert.equal(error.details['hadWorkError'], false);
        assert.ok(error.cause instanceof AggregateError);
        assert.equal((error.cause as AggregateError).errors.length, 1);
        return true;
      },
    );
    assert.equal(provider.calls.filter((call) => call.method === 'destroy').length, 1);
    assert.ok(eventTypes(audit.events).includes('hands_teardown_failed'));
  });

  it('si trabajo y teardown fallan, ambos aparecen en la causa', async () => {
    const clock = createManualClock();
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({
      clock,
      execHandler: () => { throw new BrainHandsError('exec_failed', 'falló el modelo'); },
    }));
    provider.failNext('destroy');
    const runner = new HandsRunner({ provider, clock, idFactory: sequentialIds() });

    await assert.rejects(
      () => runner.run({ code: { source: 'x' } }),
      (error: unknown) => {
        if (!isBrainHandsError(error, 'teardown_failed')) return false;
        assert.equal(error.details['hadWorkError'], true);
        assert.equal(error.details['primaryCode'], 'exec_failed');
        assert.ok(error.cause instanceof AggregateError);
        assert.equal((error.cause as AggregateError).errors.length, 2);
        return true;
      },
    );
  });

  it('valida TTL, timeout, entorno y código antes de crear nada', async () => {
    const clock = createManualClock();
    const provider = new RecordingMachineProvider(new MemoryMachineProvider({ clock }));
    const runner = new HandsRunner({ provider, clock, idFactory: sequentialIds() });
    const reject = (request: unknown) => assert.rejects(
      () => runner.run(request as never),
      (error: unknown) => isBrainHandsError(error),
    );

    await reject({ code: { source: 'x' }, ttlMs: 10 });
    await reject({ code: { source: 'x' }, timeoutMs: 0 });
    await reject({ code: { source: 'x' }, env: { 'llave-mala': 'v' } });
    await reject({ code: { source: '' } });
    await reject({ code: { ...prepareCode({ source: 'x' }), sha256: '0'.repeat(64) } });
    await reject(null);
    assert.equal(provider.calls.length, 0);
  });

  it('corridas distintas no comparten máquina ni estado', async () => {
    const clock = createManualClock();
    const holder: { provider?: MemoryMachineProvider } = {};
    const provider = new MemoryMachineProvider({
      clock,
      execHandler: async (id, request) => {
        const memory = holder.provider;
        if (memory === undefined) throw new BrainHandsError('provider_failed', 'proveedor no inicializado');
        const source = await memory.readFile(id, request.argv[request.argv.length - 1] as string);
        return { exitCode: 0, stdout: source, stderr: '' };
      },
    });
    holder.provider = provider;
    const runner = new HandsRunner({ provider, clock, idFactory: sequentialIds() });
    const first = await runner.run({ code: { source: 'uno' } });
    const second = await runner.run({ code: { source: 'dos' } });
    assert.notEqual(first.machineId, second.machineId);
    assert.equal(first.stdout, 'uno');
    assert.equal(second.stdout, 'dos');
    assert.equal((await provider.get(first.machineId)).state, 'destroyed');
    assert.equal((await provider.get(second.machineId)).state, 'destroyed');
  });

  it('withHands garantiza teardown para trabajo genérico y rechaza la casa', async () => {
    const clock = createManualClock();
    const provider = new MemoryMachineProvider({ clock });
    const session = await withHands(
      { provider, clock, spec: { name: 'manos-genericas', role: 'hands', ttlMs: 5_000 } },
      async () => 42,
    );
    assert.equal(session.value, 42);
    assert.equal((await provider.get(session.machine.id)).state, 'destroyed');
    await assert.rejects(
      () => withHands(
        { provider, clock, spec: { name: 'casa', role: 'home' } },
        async () => 1,
      ),
      (error: unknown) => isBrainHandsError(error, 'invalid_argument'),
    );
  });
});
