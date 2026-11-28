// Flujo completo de reconstrucción contra servidores falsos: la API de
// Sprites, el gateway de Box y el gateway de Pinecone son node:http real.
// El ejecutor de git y el escritor de archivos son dobles en memoria que
// registran cada llamada; no fingen éxito: sus efectos se comprueban.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createApiSpriteControl } from '../src/control.ts';
import { isSpriteRebuildError, type SpriteRebuildError } from '../src/errors.ts';
import { checkHealth, rebuildSprite } from '../src/rebuild.ts';
import { createFakeExecutor, createMemoryFileWriter } from '../src/testing.ts';
import { fetchTransport } from '../src/transport.ts';
import type { CommandExecutor, FileWriter, HttpTransport, RebuildDeps, RebuildPlan } from '../src/types.ts';
import { jsonReply, redirectFetch, startFakeHttp, textReply, type FakeHandler, type FakeHttpServer } from './fakes.ts';

const FAKE_TOKEN = 'token-falso-de-prueba'; // valor inventado: nunca una credencial real
const BOX_BODY = '# Notas del agente\nContenido desde Box.\n';
const PINECONE_ENTRIES = {
  entries: [
    { id: 'doc-1', path: 'memoria/uno.md', content: 'Uno desde Pinecone' },
    { id: 'doc-2', path: 'memoria/dos.md', content: 'Dos desde Pinecone' },
  ],
};

interface FlowState {
  spriteUrl: string;
  healthCalls: number;
  healthReadyAfter: number;
  createBodies: string[];
  serviceBodies: string[];
}

function flowHandler(state: FlowState): FakeHandler {
  return (request) => {
    if (request.method === 'POST' && request.path === '/v1/sprites') {
      state.createBodies.push(request.body);
      return jsonReply({
        id: 'sprite-1', name: 'reconstruido-demo', organization: 'demo',
        url: state.spriteUrl, status: 'running',
      }, 201);
    }
    if (request.method === 'PUT' && request.path === '/v1/sprites/reconstruido-demo/services/web') {
      state.serviceBodies.push(request.body);
      return jsonReply({ name: 'web', cmd: 'node', args: ['server.js'], needs: [] });
    }
    if (request.path.startsWith('/v1/gateway/box/conn_box/')) return textReply(BOX_BODY);
    if (request.path.startsWith('/v1/gateway/pinecone/conn_pc/')) return jsonReply(PINECONE_ENTRIES);
    if (request.path === '/healthz') {
      state.healthCalls += 1;
      const ready = state.healthCalls >= state.healthReadyAfter;
      return textReply(ready ? 'ok' : 'calentando', ready ? 200 : 503);
    }
    return jsonReply({ error: 'ruta no prevista en el servidor falso' }, 404);
  };
}

async function withServer<T>(
  handler: (state: FlowState) => FakeHandler,
  run: (context: { server: FakeHttpServer; state: FlowState }) => Promise<T>,
): Promise<T> {
  const state: FlowState = {
    spriteUrl: '', healthCalls: 0, healthReadyAfter: 1, createBodies: [], serviceBodies: [],
  };
  const server = await startFakeHttp(handler(state));
  state.spriteUrl = server.baseUrl;
  try {
    return await run({ server, state });
  } finally {
    await server.close();
  }
}

function plan(): RebuildPlan {
  return {
    sprite: { name: 'reconstruido-demo', urlAuth: 'public', labels: ['demo'] },
    git: {
      repoUrl: 'https://example.invalid/chicken-dinner.git', ref: 'main',
      dest: 'workspace/chicken-dinner',
    },
    files: [{
      path: 'agent.md',
      source: {
        auth: { kind: 'gateway', provider: 'box', connectionId: 'conn_box' },
        path: '/files/agent.md',
      },
    }],
    index: [{
      name: 'recuerdos',
      source: {
        auth: { kind: 'gateway', provider: 'pinecone', connectionId: 'conn_pc' },
        path: '/indexes/recuerdos', method: 'POST', body: '{"namespace":"demo"}',
      },
      outputPath: '.sprite-rebuild/index/recuerdos.json',
    }],
    service: { name: 'web', cmd: 'node', args: ['server.js'], httpPort: 8080, needs: [] },
    health: { path: '/healthz', expectedStatus: 200, attempts: 3, intervalMs: 5 },
  };
}

function depsFor(
  server: FakeHttpServer,
  executor: CommandExecutor,
  files: FileWriter,
  sleeps: number[],
  transport?: HttpTransport,
): RebuildDeps {
  const http = transport ?? fetchTransport(redirectFetch(server.baseUrl));
  return {
    control: createApiSpriteControl({ token: FAKE_TOKEN, apiBase: server.baseUrl, transport: http }),
    executor,
    transport: http,
    files,
    sleep: async (ms: number): Promise<void> => { sleeps.push(ms); },
  };
}

function expectError(error: unknown, code: string): asserts error is SpriteRebuildError {
  assert.ok(isSpriteRebuildError(error), `se esperaba SpriteRebuildError, se recibió ${String(error)}`);
  assert.equal(error.code, code);
  assert.equal(error.message.includes(FAKE_TOKEN), false);
}

describe('reconstrucción git + Box + Pinecone', () => {
  it('clona, hidrata fuentes, registra el servicio y espera a health', async () => {
    await withServer(flowHandler, async ({ server, state }) => {
      state.healthReadyAfter = 2;
      const executor = createFakeExecutor();
      const files = createMemoryFileWriter();
      const sleeps: number[] = [];
      const deps = depsFor(server, executor, files, sleeps);
      const result = await rebuildSprite(plan(), deps);

      assert.equal(result.sprite.id, 'sprite-1');
      assert.deepEqual(result.steps.map((step) => step.name), [
        'create-sprite', 'label', 'git-clone', 'remote-file', 'index', 'register-service', 'health',
      ]);
      assert.deepEqual(result.steps.map((step) => step.detail), [
        'reconstruido-demo', 'etiqueta 1', 'workspace/chicken-dinner', 'agent.md',
        'recuerdos: 2 entradas', 'web', '200 en 2 intentos',
      ]);
      assert.deepEqual(result.health, { url: server.baseUrl, status: 200, attempts: 2 });
      assert.deepEqual(sleeps, [5]);
      assert.equal(state.healthCalls, 2);

      assert.deepEqual(executor.calls.map((call) => call.argv), [
        ['sprite', 'config', 'update', '-s', 'reconstruido-demo', '--label', 'demo'],
        ['git', 'clone', '--branch', 'main', '--',
          'https://example.invalid/chicken-dinner.git', 'workspace/chicken-dinner'],
      ]);

      const create = server.requests.find((request) => request.method === 'POST' && request.path === '/v1/sprites');
      assert.ok(create);
      assert.equal(create.headers['authorization'], `Bearer ${FAKE_TOKEN}`);
      assert.deepEqual(JSON.parse(create.body), {
        name: 'reconstruido-demo', url_settings: { auth: 'public' },
      });
      const service = server.requests.find((request) => request.method === 'PUT');
      assert.ok(service);
      assert.deepEqual(JSON.parse(service.body), {
        cmd: 'node', args: ['server.js'], needs: [], http_port: 8080,
      });

      const gateway = server.requests.filter((request) => request.path.startsWith('/v1/gateway/'));
      assert.equal(gateway.length, 2);
      for (const request of gateway) assert.equal(request.headers['authorization'], undefined);
      const box = gateway.find((request) => request.path.includes('/box/'));
      assert.ok(box);
      assert.equal(box.method, 'GET');
      assert.equal(box.path, '/v1/gateway/box/conn_box/files/agent.md');
      const pinecone = gateway.find((request) => request.path.includes('/pinecone/'));
      assert.ok(pinecone);
      assert.equal(pinecone.method, 'POST');
      assert.equal(pinecone.path, '/v1/gateway/pinecone/conn_pc/indexes/recuerdos');
      assert.equal(pinecone.body, '{"namespace":"demo"}');

      assert.equal(files.files.get('agent.md'), BOX_BODY);
      assert.equal(files.files.get('memoria/uno.md'), 'Uno desde Pinecone');
      assert.equal(files.files.get('memoria/dos.md'), 'Dos desde Pinecone');
      const manifest = files.files.get('.sprite-rebuild/index/recuerdos.json');
      assert.ok(manifest);
      assert.deepEqual(JSON.parse(manifest), {
        name: 'recuerdos', count: 2,
        entries: [{ id: 'doc-1', path: 'memoria/uno.md' }, { id: 'doc-2', path: 'memoria/dos.md' }],
      });
      assert.equal(manifest.includes('Uno desde Pinecone'), false);
      assert.equal(JSON.stringify(result).includes(FAKE_TOKEN), false);
      assert.equal(JSON.stringify(server.requests).includes(FAKE_TOKEN), true);
    });
  });

  it('las escrituras y el PUT del servicio convergen al repetir el plan', async () => {
    await withServer(flowHandler, async ({ server, state }) => {
      const executor = createFakeExecutor();
      const files = createMemoryFileWriter();
      const deps = depsFor(server, executor, files, []);
      const first = await rebuildSprite(plan(), deps);
      const snapshot = new Map(files.files);
      const second = await rebuildSprite(plan(), deps);

      assert.deepEqual(second.steps, first.steps);
      assert.deepEqual(second.health, first.health);
      assert.deepEqual([...files.files.entries()], [...snapshot.entries()]);
      assert.equal(files.files.size, 4);
      assert.deepEqual(state.serviceBodies[0], state.serviceBodies[1]);
      assert.deepEqual(state.createBodies[0], state.createBodies[1]);
      assert.equal(state.serviceBodies.length, 2);
      assert.equal(state.healthCalls, 2);
      assert.equal(executor.calls.length, 4);
      // La creación del Sprite y el git clone NO son idempotentes: se ejecutan
      // dos veces. Solo el PUT del servicio y las escrituras convergen; el test
      // siguiente comprueba que la API rechaza la creación duplicada.
    });
  });

  it('un Sprite duplicado se reporta como error, no se silencia', async () => {
    let creates = 0;
    await withServer((state) => (request) => {
      if (request.method === 'POST' && request.path === '/v1/sprites') {
        creates += 1;
        return creates === 1
          ? flowHandler(state)(request)
          : jsonReply({ error: 'nombre en uso' }, 400);
      }
      return flowHandler(state)(request);
    }, async ({ server }) => {
      const executor = createFakeExecutor();
      const deps = depsFor(server, executor, createMemoryFileWriter(), []);
      await rebuildSprite(plan(), deps);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'api_error');
        assert.equal(error.status, 400);
        return true;
      });
      assert.equal(server.requests.filter((request) => request.method === 'PUT').length, 1);
      assert.equal(executor.calls.length, 2);
    });
  });

  it('un git clone fallido detiene el flujo antes de escribir o registrar', async () => {
    await withServer(flowHandler, async ({ server }) => {
      const executor = createFakeExecutor(() => ({ exitCode: 128, stdout: '', stderr: 'rechazo' }));
      const files = createMemoryFileWriter();
      const deps = depsFor(server, executor, files, []);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'executor_failed');
        assert.equal(error.details['exitCode'], 128);
        return true;
      });
      assert.equal(files.files.size, 0);
      assert.equal(server.requests.some((request) => request.method === 'PUT'), false);
      assert.equal(server.requests.some((request) => request.path === '/healthz'), false);
    });
  });

  it('un 403 de Box se tipa como api_error y no se escribe el archivo', async () => {
    await withServer((state) => (request) => {
      if (request.path.startsWith('/v1/gateway/box/')) return textReply('acceso denegado', 403);
      return flowHandler(state)(request);
    }, async ({ server }) => {
      const files = createMemoryFileWriter();
      const deps = depsFor(server, createFakeExecutor(), files, []);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'api_error');
        assert.equal(error.status, 403);
        return true;
      });
      assert.equal(files.files.size, 0);
    });
  });

  it('un índice con JSON inválido no genera manifiesto', async () => {
    await withServer((state) => (request) => {
      if (request.path.startsWith('/v1/gateway/pinecone/')) return textReply('no-es-json');
      return flowHandler(state)(request);
    }, async ({ server }) => {
      const files = createMemoryFileWriter();
      const deps = depsFor(server, createFakeExecutor(), files, []);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'api_error');
        assert.equal(error.message.includes('JSON inválido'), true);
        return true;
      });
      assert.deepEqual([...files.files.keys()], ['agent.md']);
    });
  });

  it('health agota los intentos y devuelve health_check_failed', async () => {
    await withServer(flowHandler, async ({ server, state }) => {
      state.healthReadyAfter = 99;
      const sleeps: number[] = [];
      const deps = depsFor(server, createFakeExecutor(), createMemoryFileWriter(), sleeps);
      await assert.rejects(rebuildSprite({
        ...plan(), health: { path: '/healthz', attempts: 3, intervalMs: 7 },
      }, deps), (error: unknown) => {
        expectError(error, 'health_check_failed');
        assert.deepEqual(error.details, { attempts: 3, expected: 200, status: 503 });
        return true;
      });
      assert.deepEqual(sleeps, [7, 7]);
      assert.equal(server.requests.filter((request) => request.path === '/healthz').length, 3);
    });
  });

  it('una ruta de archivo con traversal se rechaza sin efectos secundarios', async () => {
    await withServer(flowHandler, async ({ server }) => {
      const executor = createFakeExecutor();
      const deps = depsFor(server, executor, createMemoryFileWriter(), []);
      const bad = plan();
      assert.ok(bad.files);
      await assert.rejects(rebuildSprite({
        ...bad,
        files: [{ ...bad.files[0]!, path: '../secreto.md' }],
      }, deps), (error: unknown) => {
        expectError(error, 'invalid_input');
        return true;
      });
      assert.equal(server.requests.length, 0);
      assert.equal(executor.calls.length, 0);
    });
  });

  it('un fallo de red al descargar se tipa como transport_failed', async () => {
    await withServer(flowHandler, async ({ server }) => {
      const transport: HttpTransport = async (request) => {
        if (request.url.includes('/gateway/box/')) throw new Error('fallo de red con dato sensible');
        return await fetchTransport(redirectFetch(server.baseUrl))(request);
      };
      const deps = depsFor(server, createFakeExecutor(), createMemoryFileWriter(), [], transport);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'transport_failed');
        assert.equal(error.message.includes('dato sensible'), false);
        return true;
      });
    });
  });

  it('un timeout en la descarga de Box se tipa como transport_failed', async () => {
    await withServer((state) => async (request) => {
      if (request.path.startsWith('/v1/gateway/box/')) {
        await new Promise<void>((resolve) => setTimeout(resolve, 150));
      }
      return flowHandler(state)(request);
    }, async ({ server }) => {
      const original = plan();
      assert.ok(original.files);
      const first = original.files[0]!;
      const deps = depsFor(server, createFakeExecutor(), createMemoryFileWriter(), []);
      await assert.rejects(rebuildSprite({
        ...original,
        files: [{ ...first, source: { ...first.source, timeoutMs: 20 } }],
      }, deps), (error: unknown) => {
        expectError(error, 'transport_failed');
        return true;
      });
    });
  });

  it('un fallo de red en health se tipa como transport_failed', async () => {
    await withServer(flowHandler, async ({ server }) => {
      const base = fetchTransport(redirectFetch(server.baseUrl));
      const transport: HttpTransport = async (request) => {
        if (request.url.endsWith('/healthz')) throw new Error('health inaccesible');
        return await base(request);
      };
      const deps = depsFor(server, createFakeExecutor(), createMemoryFileWriter(), [], transport);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'transport_failed');
        assert.equal(error.message.includes('health inaccesible'), false);
        return true;
      });
    });
  });

  it('un 401 al crear el Sprite impide cualquier paso posterior', async () => {
    await withServer(() => () => jsonReply({ error: 'no autorizado' }, 401), async ({ server }) => {
      const executor = createFakeExecutor();
      const deps = depsFor(server, executor, createMemoryFileWriter(), []);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'api_error');
        assert.equal(error.status, 401);
        return true;
      });
      assert.equal(executor.calls.length, 0);
      assert.equal(server.requests.length, 1);
    });
  });

  it('un error al registrar el servicio impide el health check', async () => {
    await withServer((state) => (request) => {
      if (request.method === 'PUT') return jsonReply({ error: 'service roto' }, 500);
      return flowHandler(state)(request);
    }, async ({ server }) => {
      const deps = depsFor(server, createFakeExecutor(), createMemoryFileWriter(), []);
      await assert.rejects(rebuildSprite(plan(), deps), (error: unknown) => {
        expectError(error, 'api_error');
        assert.equal(error.status, 500);
        return true;
      });
      assert.equal(server.requests.some((request) => request.path === '/healthz'), false);
    });
  });
});

describe('checkHealth', () => {
  it('acepta un estado esperado distinto y compone la URL', async () => {
    const server = await startFakeHttp(() => textReply('listo', 204));
    try {
      const transport = fetchTransport(redirectFetch(server.baseUrl));
      assert.deepEqual(await checkHealth(transport, `${server.baseUrl}/`, {
        path: '/ready/', expectedStatus: 204, attempts: 1, intervalMs: 1,
      }), { status: 204, attempts: 1 });
      assert.equal(server.requests[0]?.path, '/ready/');
    } finally {
      await server.close();
    }
  });

  it('un health que no responde agota su timeout como transport_failed', async () => {
    const server = await startFakeHttp(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      return textReply('tarde');
    });
    try {
      await assert.rejects(checkHealth(
        fetchTransport(redirectFetch(server.baseUrl)), server.baseUrl,
        { attempts: 1, timeoutMs: 20 },
      ), (error: unknown) => isSpriteRebuildError(error, 'transport_failed'));
    } finally {
      await server.close();
    }
  });

  it('rechaza attempts no enteros o menores que uno', async () => {
    const transport: HttpTransport = async () => ({ status: 200, body: '' });
    for (const attempts of [0, -1, 1.5]) {
      await assert.rejects(checkHealth(transport, 'http://127.0.0.1', { attempts }), (error: unknown) => {
        expectError(error, 'invalid_input');
        return true;
      });
    }
  });
});
