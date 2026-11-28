import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SpriteServices,
  assertServiceStarted,
  parseServiceStream,
  serviceCreateArgs,
  validateServiceDefinition,
  type ServiceDefinition,
} from '../src/services.ts';
import { isRuntimeError } from '../src/errors.ts';
import { createFakeExecutor } from '../src/testing.ts';

describe('definición de service', () => {
  it('construye el comando sprite-env con http-port 8080', () => {
    const def: ServiceDefinition = {
      name: 'web',
      cmd: 'node',
      args: ['server.js', '--port=8080'],
      env: { NODE_ENV: 'prod' },
      dir: '/home/sprite/app',
      needs: ['db'],
      httpPort: 8080,
    };
    assert.deepEqual(serviceCreateArgs(def), [
      'sprite-env',
      'services',
      'create',
      'web',
      '--cmd',
      'node',
      '--args',
      'server.js,--port=8080',
      '--env',
      'NODE_ENV=prod',
      '--dir',
      '/home/sprite/app',
      '--needs',
      'db',
      '--http-port',
      '8080',
    ]);
  });

  it('rechaza comandos con argumentos, comas y puertos inválidos', () => {
    const base: ServiceDefinition = { name: 'web', cmd: 'node' };
    assert.doesNotThrow(() => validateServiceDefinition(base));
    assert.throws(() => validateServiceDefinition({ ...base, cmd: 'node server.js' }), /--cmd/);
    assert.throws(() => validateServiceDefinition({ ...base, args: ['a,b'] }), /comas/);
    assert.throws(() => validateServiceDefinition({ ...base, name: 'bad name' }), /nombre/);
    assert.throws(() => validateServiceDefinition({ ...base, httpPort: 70000 }), /puerto/);
  });
});

describe('stream NDJSON de sprite-env', () => {
  it('parsea started, complete y exit', () => {
    const events = parseServiceStream([
      '{"type":"started","timestamp":1}',
      '{"type":"complete","log_files":{"combined":"/.sprite/logs/services/web.log"},"timestamp":2}',
      '',
      '{"type":"exit","exit_code":0,"timestamp":3}',
    ].join('\n'));
    assert.deepEqual(events, [
      { type: 'started', timestamp: 1 },
      { type: 'complete', logFiles: { combined: '/.sprite/logs/services/web.log' }, timestamp: 2 },
      { type: 'exit', exitCode: 0, timestamp: 3 },
    ]);
    assert.doesNotThrow(() => assertServiceStarted(events));
  });

  it('un exit con código distinto de cero es un error tipado', () => {
    const events = parseServiceStream('{"type":"started","timestamp":1}\n{"type":"exit","exit_code":1,"timestamp":2}');
    assert.throws(() => assertServiceStarted(events), (error: unknown) => isRuntimeError(error, 'service_failed'));
  });

  it('NDJSON corrupto es protocol', () => {
    assert.throws(() => parseServiceStream('no es json'), (error: unknown) => isRuntimeError(error, 'protocol'));
  });
});

describe('SpriteServices', () => {
  it('registra un service HTTP en 8080 con el ejecutor inyectado', async () => {
    const fake = createFakeExecutor(() => ({ stdout: '{"type":"started","timestamp":1}', stderr: '', exitCode: 0 }));
    const services = new SpriteServices(fake.executor);
    const events = await services.registerHttpService({ name: 'web', cmd: 'node', args: ['server.js'] });
    assert.equal(events[0]?.type, 'started');
    assert.deepEqual(fake.calls[0]?.argv, [
      'sprite-env',
      'services',
      'create',
      'web',
      '--cmd',
      'node',
      '--args',
      'server.js',
      '--http-port',
      '8080',
    ]);
  });

  it('get, list, start, stop, restart, signal y delete usan los comandos documentados', async () => {
    const fake = createFakeExecutor((request) => ({
      stdout: request.argv.includes('get')
        ? JSON.stringify({ name: 'web', cmd: 'node', args: [], http_port: 8080, state: { name: 'web', status: 'running', pid: 12 } })
        : request.argv.includes('list')
          ? JSON.stringify([{ name: 'web', cmd: 'node', args: [], http_port: 8080 }])
          : '{"type":"started","timestamp":1}',
      stderr: '',
      exitCode: 0,
    }));
    const services = new SpriteServices(fake.executor);
    const got = await services.get('web');
    assert.equal(got.httpPort, 8080);
    assert.equal(got.state?.pid, 12);
    assert.equal((await services.list())[0]?.name, 'web');
    await services.start('web');
    await services.stop('web');
    await services.restart('web');
    await services.signal('web', 'HUP');
    await services.delete('web');
    assert.deepEqual(
      fake.calls.map((call) => call.argv.join(' ')),
      [
        'sprite-env services get web',
        'sprite-env services list',
        'sprite-env services start web',
        'sprite-env services stop web',
        'sprite-env services restart web',
        'sprite-env services signal web HUP',
        'sprite-env services delete web',
      ],
    );
  });

  it('un fallo del ejecutor no filtra stderr ni llaves en el mensaje', async () => {
    const fake = createFakeExecutor(() => ({
      stdout: '',
      stderr: 'SECRETO_SUPER_SECRETO=abc123',
      exitCode: 7,
    }));
    const services = new SpriteServices(fake.executor);
    try {
      await services.create({ name: 'web', cmd: 'node' });
      assert.fail('debió lanzar');
    } catch (error) {
      assert.ok(isRuntimeError(error, 'service_failed'));
      assert.ok(!error.message.includes('SECRETO'));
      assert.ok(!error.message.includes('abc123'));
    }
  });

  it('acepta un parser de list inyectado si el formato del CLI difiere', async () => {
    const fake = createFakeExecutor(() => ({ stdout: 'web running 8080', stderr: '', exitCode: 0 }));
    const services = new SpriteServices(fake.executor, {
      parseList: (stdout) => stdout.split(' ').slice(0, 1).map((name) => ({ name, cmd: 'node', args: [], httpPort: 8080 })),
    });
    assert.deepEqual((await services.list()).map((service) => service.name), ['web']);
  });
});
