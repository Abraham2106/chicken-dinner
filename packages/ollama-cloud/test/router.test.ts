import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaError, isOllamaError } from '../src/errors.ts';
import { createTaskRouter, type ChatExecutor } from '../src/router.ts';
import type { ChatRequest, ChatResult } from '../src/types.ts';

const result: ChatResult = {
  model: 'm',
  createdAt: undefined,
  content: 'ok',
  thinking: undefined,
  doneReason: 'stop',
  toolCalls: [],
  usage: {
    promptEvalCount: 1,
    promptEvalCachedCount: 0,
    evalCount: 1,
    totalDurationNs: 1,
    loadDurationNs: 0,
    promptEvalDurationNs: 0,
    evalDurationNs: 1,
    reported: true,
  },
  firstTokenMs: null,
};

function executor(calls: ChatRequest[]): ChatExecutor {
  return {
    async chat(request) {
      calls.push(request);
      return result;
    },
  };
}

test('cada tarea elige su modelo con razón registrada', () => {
  const calls: ChatRequest[] = [];
  const fixedDate = new Date('2026-11-27T00:00:00.000Z');
  const router = createTaskRouter({
    name: 'hack',
    now: () => fixedDate,
    executor: executor(calls),
    routes: [
      { task: 'fuzz-input', model: 'nemotron-3-nano:30b', reason: 'genera entradas malformadas baratas' },
      { task: 'triage', model: 'kimi-k3', reason: 'analiza crashes con contexto largo', options: { num_ctx: 64_000 } },
    ],
    fallback: { task: '*', model: 'kimi-k3', reason: 'analiza crashes con contexto largo' },
  });
  const first = router.route('fuzz-input');
  assert.equal(first.model, 'nemotron-3-nano:30b');
  assert.equal(first.reason, 'genera entradas malformadas baratas');
  assert.equal(first.decidedAt, fixedDate.toISOString());
  assert.equal(first.id, 'hack-1');
  assert.equal(router.history().length, 1);

  const fallback = router.route('desconocida');
  assert.equal(fallback.model, 'kimi-k3');
  assert.match(fallback.reason, /crashes/);
  assert.equal(router.history().length, 2);
  assert.equal(router.history()[0], first);
  assert.notEqual(router.history(), router.history());
});

test('run usa el modelo de la tarea y propaga errores del ejecutor', async () => {
  const calls: ChatRequest[] = [];
  const router = createTaskRouter({
    routes: [{ task: 'resumen', model: 'glm-5.3', reason: 'barato y rápido', options: { temperature: 0 } }],
    executor: executor(calls),
  });
  const out = await router.run('resumen', [{ role: 'user', content: 'texto' }], { num_ctx: 8192 });
  assert.equal(out.result.content, 'ok');
  assert.equal(out.decision.model, 'glm-5.3');
  assert.equal(calls[0]?.model, 'glm-5.3');
  assert.deepEqual(calls[0]?.options, { temperature: 0, num_ctx: 8192 });

  const failing = createTaskRouter({
    routes: [{ task: 'falla', model: 'm', reason: 'prueba' }],
    executor: {
      async chat() {
        throw new OllamaError('server', 'fallo del proveedor');
      },
    },
  });
  await assert.rejects(
    () => failing.run('falla', []),
    (error: unknown) => isOllamaError(error, 'server'),
  );
  assert.equal(failing.history().length, 1);
});

test('sin ruta ni fallback falla; rutas duplicadas o sin razón se rechazan', () => {
  const router = createTaskRouter({ routes: [], executor: executor([]) });
  assert.throws(
    () => router.route('nada'),
    (error: unknown) => isOllamaError(error, 'no_route'),
  );
  assert.throws(
    () => createTaskRouter({
      routes: [
        { task: 'x', model: 'a', reason: 'uno' },
        { task: 'x', model: 'b', reason: 'dos' },
      ],
      executor: executor([]),
    }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
  assert.throws(
    () => createTaskRouter({
      routes: [{ task: 'x', model: 'a', reason: '' }],
      executor: executor([]),
    }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});
