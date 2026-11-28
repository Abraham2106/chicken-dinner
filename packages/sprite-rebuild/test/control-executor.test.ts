// Adapters de control de Sprites y de ejecución/escritura. El control por API
// habla node:http real; el control por CLI usa un executor falso que registra
// argv. El executor real lanza procesos de Node y el escritor real usa un
// directorio temporal: ninguno se sustituye por un doble que "finja" éxito.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApiSpriteControl, createCliSpriteControl } from '../src/control.ts';
import { isSpriteRebuildError } from '../src/errors.ts';
import { createFsFileWriter, createNodeCommandExecutor, validateWritePath } from '../src/executor.ts';
import { createFakeExecutor } from '../src/testing.ts';
import { fetchTransport } from '../src/transport.ts';
import type { CreateSpriteSpec, ServiceSpec, SpriteView } from '../src/types.ts';
import { jsonReply, redirectFetch, startFakeHttp, type FakeHttpServer } from './fakes.ts';

const FAKE_TOKEN = 'token-falso-de-prueba';
const SPRITE: SpriteView = {
  id: 'sprite-1', name: 'demo-rebuild', organization: 'demo',
  url: 'https://demo-rebuild.sprites.app', status: 'running',
};
const SERVICE: ServiceSpec = {
  name: 'web', cmd: 'node', args: ['server.js'], httpPort: 8080,
  dir: '/app', needs: ['db'], env: { MODE: 'demo' },
};

function apiControl(server: FakeHttpServer) {
  return createApiSpriteControl({
    token: FAKE_TOKEN, apiBase: server.baseUrl, transport: fetchTransport(redirectFetch(server.baseUrl)),
  });
}

async function withApiServer<T>(
  handler: Parameters<typeof startFakeHttp>[0],
  run: (server: FakeHttpServer) => Promise<T>,
): Promise<T> {
  const server = await startFakeHttp(handler);
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

describe('control de Sprites por API', () => {
  it('crea un Sprite con Authorization y registra el service con PUT', async () => {
    await withApiServer((request) => {
      if (request.method === 'POST') return jsonReply(SPRITE, 201);
      if (request.method === 'PUT') return jsonReply({ name: 'web', cmd: 'node', args: [], needs: [] });
      return jsonReply({ error: 'método no previsto' }, 405);
    }, async (server) => {
      const control = apiControl(server);
      const created = await control.createSprite({ name: 'demo-rebuild', urlAuth: 'public' });
      assert.deepEqual(created, SPRITE);
      await control.registerService('demo-rebuild', SERVICE);

      const create = server.requests[0];
      assert.ok(create);
      assert.equal(create.method, 'POST');
      assert.equal(create.path, '/v1/sprites');
      assert.equal(create.headers['authorization'], `Bearer ${FAKE_TOKEN}`);
      assert.equal(create.headers['content-type'], 'application/json');
      assert.deepEqual(JSON.parse(create.body), {
        name: 'demo-rebuild', url_settings: { auth: 'public' },
      });

      const service = server.requests[1];
      assert.ok(service);
      assert.equal(service.method, 'PUT');
      assert.equal(service.path, '/v1/sprites/demo-rebuild/services/web');
      assert.equal(service.headers['authorization'], `Bearer ${FAKE_TOKEN}`);
      assert.deepEqual(JSON.parse(service.body), {
        cmd: 'node', args: ['server.js'], needs: ['db'],
        http_port: 8080, dir: '/app', env: { MODE: 'demo' },
      });
    });
  });

  it('el PUT de services es idempotente: repetirlo deja la misma petición', async () => {
    await withApiServer(() => jsonReply({ name: 'web', cmd: 'node', args: [], needs: [] }), async (server) => {
      const control = apiControl(server);
      await control.registerService('demo-rebuild', SERVICE);
      await control.registerService('demo-rebuild', SERVICE);
      assert.equal(server.requests.length, 2);
      assert.equal(server.requests[0]?.body, server.requests[1]?.body);
      assert.equal(server.requests[0]?.path, server.requests[1]?.path);
    });
  });

  it('tipa respuestas inesperadas sin filtrar el token', async () => {
    await withApiServer(() => jsonReply({ error: 'denegado' }, 401), async (server) => {
      await assert.rejects(apiControl(server).createSprite({ name: 'demo-rebuild' }), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        assert.equal(error.status, 401);
        assert.equal(error.message.includes(FAKE_TOKEN), false);
        return true;
      });
    });
    await withApiServer(() => jsonReply({ id: 'sprite-1' }, 201), async (server) => {
      await assert.rejects(apiControl(server).createSprite({ name: 'demo-rebuild' }), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        return true;
      });
    });
    await withApiServer(() => ({ status: 201, body: 'no-es-json', contentType: 'application/json' }), async (server) => {
      await assert.rejects(apiControl(server).createSprite({ name: 'demo-rebuild' }), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        assert.equal(error.message.includes('JSON inválido'), true);
        return true;
      });
    });
    await withApiServer(() => jsonReply([]), async (server) => {
      await assert.rejects(apiControl(server).registerService('demo-rebuild', SERVICE), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        return true;
      });
    });
  });

  it('rechaza nombres, tokens y parámetros con caracteres de control', async () => {
    assert.throws(
      () => createApiSpriteControl({ token: 'token\r\nx', transport: async () => ({ status: 200, body: '' }) }),
      (error: unknown) => isSpriteRebuildError(error, 'invalid_input'),
    );
    await withApiServer(() => jsonReply(SPRITE, 201), async (server) => {
      const control = apiControl(server);
      await assert.rejects(control.createSprite({ name: 'demo\nmalo' }), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'invalid_input'));
        return true;
      });
      await assert.rejects(control.registerService('demo-rebuild', { ...SERVICE, name: 'web\r\nx' }),
        (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    });
  });
});

describe('control de Sprites por CLI', () => {
  it('crea el Sprite y luego lo busca en sprite list --json', async () => {
    const executor = createFakeExecutor((request) => {
      if (request.argv[1] === 'create') return { exitCode: 0, stdout: 'creado', stderr: '' };
      return { exitCode: 0, stdout: JSON.stringify({ sprites: [{ ...SPRITE, extra: 'ignorado' }] }), stderr: '' };
    });
    const control = createCliSpriteControl(executor);
    assert.deepEqual(await control.createSprite({
      name: 'demo-rebuild', org: 'demo', labels: ['hacksgiving'], urlAuth: 'public',
    }), SPRITE);
    assert.deepEqual(executor.calls.map((call) => call.argv), [
      ['sprite', 'create', 'demo-rebuild', '--skip-console', '-o', 'demo', '--label', 'hacksgiving'],
      ['sprite', 'list', '--json', '-o', 'demo'],
    ]);
  });

  it('registra el service con los argumentos de sprite-env', async () => {
    const executor = createFakeExecutor();
    await createCliSpriteControl(executor).registerService('demo-rebuild', SERVICE);
    assert.deepEqual(executor.calls[0]?.argv, [
      'sprite-env', 'services', 'create', 'web', '--cmd', 'node', '--args', 'server.js',
      '--no-stream', '--http-port', '8080', '--dir', '/app', '--needs', 'db', '--env', 'MODE=demo',
    ]);
  });

  it('detecta códigos de salida, JSON inválido, Sprite ausente y env peligrosa', async () => {
    const failing = createFakeExecutor(() => ({ exitCode: 2, stdout: '', stderr: 'sin permiso' }));
    await assert.rejects(createCliSpriteControl(failing).createSprite({ name: 'demo-rebuild' }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.details['exitCode'], 2);
      assert.equal(error.details['stderr'], 'sin permiso');
      return true;
    });

    for (const stdout of ['no-es-json', JSON.stringify({ sprites: [] })]) {
      const executor = createFakeExecutor(() => ({ exitCode: 0, stdout, stderr: '' }));
      await assert.rejects(createCliSpriteControl(executor).createSprite({ name: 'demo-rebuild' }), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        return true;
      });
    }

    const executor = createFakeExecutor();
    await assert.rejects(createCliSpriteControl(executor).registerService('demo-rebuild', {
      ...SERVICE, env: { MALO: 'a,b' },
    }), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
  });
});

describe('executor de Node', () => {
  const executor = createNodeCommandExecutor();

  it('captura stdout y variables de entorno de un proceso real', async () => {
    const result = await executor({
      argv: [process.execPath, '-e', 'process.stdout.write(process.env.CD_TEST_VAR ?? "sin valor")'],
      env: { CD_TEST_VAR: 'valor-de-prueba' },
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'valor-de-prueba');
    assert.equal(result.stderr, '');
  });

  it('tipa un código de salida distinto de cero', async () => {
    await assert.rejects(executor({
      argv: [process.execPath, '-e', 'process.stderr.write("aviso real"); process.exit(3)'],
    }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'executor_failed'));
      assert.equal(error.details['exitCode'], 3);
      assert.equal(String(error.details['stderr']).includes('aviso real'), true);
      return true;
    });
  });

  it('tipa el tiempo de espera agotado', async () => {
    await assert.rejects(executor({
      argv: [process.execPath, '-e', 'setInterval(() => {}, 1000)'], timeoutMs: 40,
    }), (error: unknown) => isSpriteRebuildError(error, 'timeout'));
  });

  it('valida comando y timeout antes de lanzar procesos', async () => {
    await assert.rejects(executor({ argv: [] }), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    await assert.rejects(executor({ argv: [''], timeoutMs: -1 }),
      (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
  });
});

describe('escritor de archivos', () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'cd-sprite-rebuild-'));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('escribe de verdad en el filesystem y valida las rutas', async () => {
    const writer = createFsFileWriter(root);
    await writer.write('nivel/archivo.txt', 'contenido real');
    assert.equal(await readFile(join(root, 'nivel', 'archivo.txt'), 'utf8'), 'contenido real');
    assert.equal(validateWritePath('a\\b/c.txt'), 'a/b/c.txt');

    for (const path of ['/absoluto.txt', 'C:/absoluto.txt', '../salir.txt', 'a//b', 'a/./b', 'a\r\nb', '']) {
      await assert.rejects(writer.write(path, 'x'), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
      assert.throws(() => validateWritePath(path), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    }
    assert.throws(() => createFsFileWriter(''), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
  });
});
