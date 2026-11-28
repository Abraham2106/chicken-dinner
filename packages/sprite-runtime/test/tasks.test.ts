import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HEARTBEAT_MS,
  Heartbeat,
  TaskHold,
  TasksClient,
  expireToSeconds,
} from '../src/tasks.ts';
import { isRuntimeError } from '../src/errors.ts';
import { createFakeTasksServer, ManualScheduler } from '../src/testing.ts';

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('expiración', () => {
  it('acepta segundos, sufijos y el máximo de una hora', () => {
    assert.equal(expireToSeconds(90), 90);
    assert.equal(expireToSeconds('30s'), 30);
    assert.equal(expireToSeconds('5m'), 300);
    assert.equal(expireToSeconds('1h'), 3_600);
  });

  it('rechaza formatos y valores fuera de rango', () => {
    for (const value of ['5 días', '0m', '2h', -1, 3_601, 1.5]) {
      assert.throws(() => expireToSeconds(value), (error: unknown) => isRuntimeError(error, 'invalid_argument'));
    }
  });
});

describe('TasksClient', () => {
  it('valida nombres antes de tocar el transporte', async () => {
    const server = createFakeTasksServer();
    const client = new TasksClient(server.transport);
    await assert.rejects(() => client.get('bad name'), (error: unknown) => isRuntimeError(error, 'invalid_argument'));
    assert.equal(server.calls.length, 0);
  });

  it('list devuelve [] solo cuando el servidor dice que no hay tareas', async () => {
    const server = createFakeTasksServer();
    const client = new TasksClient(server.transport);
    assert.deepEqual(await client.list(), []);
    await client.create('a', '1m');
    assert.equal((await client.list()).length, 1);
  });

  it('respuesta no JSON es error de protocolo', async () => {
    const server = createFakeTasksServer();
    server.failNext(200);
    const client = new TasksClient(async () => ({ status: 200, body: 'no-json' }));
    await assert.rejects(() => client.list(), (error: unknown) => isRuntimeError(error, 'protocol'));
  });
});

describe('heartbeat', () => {
  it('refresca cada minuto con expiración de cinco minutos', async () => {
    const server = createFakeTasksServer();
    const scheduler = new ManualScheduler();
    const client = new TasksClient(server.transport);
    const heartbeat = new Heartbeat(client, 'agent', { scheduler });
    await heartbeat.start();
    assert.equal(heartbeat.running, true);
    assert.deepEqual(scheduler.intervalsMs, [DEFAULT_HEARTBEAT_MS]);
    const putCalls = server.calls.filter((call) => call.method === 'PUT');
    assert.equal(putCalls.length, 1);
    assert.deepEqual(putCalls[0]?.body, { expire: 300 });
    scheduler.tick();
    await flush();
    assert.equal(heartbeat.lastError, null);
    heartbeat.stop();
    assert.equal(heartbeat.running, false);
    assert.equal(scheduler.activeCount, 0);
  });

  it('guarda y reporta un error de latido en lugar de ignorarlo', async () => {
    const server = createFakeTasksServer();
    const scheduler = new ManualScheduler();
    const errors: unknown[] = [];
    const heartbeat = new Heartbeat(new TasksClient(server.transport), 'agent', {
      scheduler,
      onError: (error) => errors.push(error),
    });
    await heartbeat.start();
    server.failNext(503);
    scheduler.tick();
    await flush();
    assert.ok(isRuntimeError(heartbeat.lastError, 'http_status'));
    assert.equal(errors.length, 1);
    heartbeat.stop();
  });
});

describe('TaskHold', () => {
  it('mantiene la hold mientras dura el trabajo y la libera al terminar', async () => {
    const server = createFakeTasksServer();
    const hold = new TaskHold({ client: new TasksClient(server.transport), name: 'job' });
    const result = await hold.run(async () => {
      assert.equal(server.snapshot().length, 1);
      return 'hecho';
    });
    assert.equal(result, 'hecho');
    assert.equal(server.snapshot().length, 0);
  });

  it('libera la hold incluso si el trabajo falla', async () => {
    const server = createFakeTasksServer();
    const hold = new TaskHold({ client: new TasksClient(server.transport), name: 'job' });
    await assert.rejects(
      () => hold.run(() => {
        throw new Error('trabajo roto');
      }),
      /trabajo roto/,
    );
    assert.equal(server.snapshot().length, 0);
  });

  it('propaga un fallo de heartbeat y no reporta éxito', async () => {
    const server = createFakeTasksServer();
    const scheduler = new ManualScheduler();
    const hold = new TaskHold({
      client: new TasksClient(server.transport),
      name: 'job',
      scheduler,
    });
    await assert.rejects(
      () =>
        hold.run(async () => {
          server.failNext(500);
          scheduler.tick();
          await flush();
        }),
      (error: unknown) => isRuntimeError(error, 'http_status'),
    );
    assert.equal(server.snapshot().length, 0);
  });

  it('release tolera que la tarea ya haya vencido', async () => {
    const server = createFakeTasksServer();
    const client = new TasksClient(server.transport);
    await client.create('job', '1m');
    await client.remove('job');
    const hold = new TaskHold({ client, name: 'job' });
    await assert.doesNotReject(() => hold.release());
  });

  it('acquire crea la tarea explícitamente', async () => {
    const server = createFakeTasksServer();
    const hold = new TaskHold({ client: new TasksClient(server.transport), name: 'explicit' });
    const task = await hold.acquire();
    assert.equal(task.name, 'explicit');
    assert.equal(server.snapshot().length, 1);
    await hold.release();
  });
});
