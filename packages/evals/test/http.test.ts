// Adapter HTTP del juez contra un servidor node:http falso en loopback.

import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_RUBRIC, EvalsError, HttpJudgeClient, judgeRequestBody, validateJudgeResult } from '../src/index.ts';
import type { JudgeInput } from '../src/index.ts';
import { createFakeJudgeServer } from '../src/testing.ts';

function input(caseId = 'http-1'): JudgeInput {
  return {
    caseId,
    prompt: 'Explica 2+2',
    output: '4',
    rubric: DEFAULT_RUBRIC,
    rubricDigest: DEFAULT_RUBRIC.digest,
  };
}

test('el cliente HTTP obtiene un resultado válido y no envía credenciales', async () => {
  const server = await createFakeJudgeServer({ score: 3 });
  try {
    const client = new HttpJudgeClient({ endpoint: `${server.baseUrl}/judge` });
    const result = await client.judge(input());
    const validated = validateJudgeResult(result, DEFAULT_RUBRIC);
    assert.equal(validated.scores.length, DEFAULT_RUBRIC.criteria.length);

    const request = server.requests[0];
    assert.ok(request);
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/judge');
    assert.equal(request.headers['authorization'], undefined);
    assert.equal(request.headers['content-type'], 'application/json');
    const body = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(body['caseId'], 'http-1');
    assert.equal(body['output'], '4');
    assert.equal(body['rubricDigest'], DEFAULT_RUBRIC.digest);
    assert.equal(body['expected'], undefined);
  } finally {
    await server.close();
  }
});

test('un error HTTP se tipa judge_failed con el status, nunca como "no"', async () => {
  const server = await createFakeJudgeServer({ failCaseIds: ['boom'] });
  try {
    const client = new HttpJudgeClient({ endpoint: `${server.baseUrl}/judge` });
    await assert.rejects(
      client.judge(input('boom')),
      (error: unknown) => error instanceof EvalsError && error.code === 'judge_failed' && error.status === 500,
    );
  } finally {
    await server.close();
  }
});

test('un JSON malformado se tipa invalid_judge_result', async () => {
  const server = await createFakeJudgeServer({ malformedCaseIds: ['roto'] });
  try {
    const client = new HttpJudgeClient({ endpoint: `${server.baseUrl}/judge` });
    await assert.rejects(
      client.judge(input('roto')),
      (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
    );
  } finally {
    await server.close();
  }
});

test('una huella alterada se tipa rubric_mismatch', async () => {
  const server = await createFakeJudgeServer({ mismatchCaseIds: ['alterado'] });
  try {
    const client = new HttpJudgeClient({ endpoint: `${server.baseUrl}/judge` });
    await assert.rejects(
      client.judge(input('alterado')),
      (error: unknown) => error instanceof EvalsError && error.code === 'rubric_mismatch',
    );
  } finally {
    await server.close();
  }
});

test('un fallo de transporte se tipa transport y conserva la causa', async () => {
  const cause = new Error('red caída');
  const client = new HttpJudgeClient({
    endpoint: 'http://127.0.0.1:1/judge',
    fetchImpl: async () => {
      throw cause;
    },
  });
  await assert.rejects(
    client.judge(input()),
    (error: unknown) => error instanceof EvalsError && error.code === 'transport' && error.cause === cause,
  );
});

test('el endpoint se valida y nunca acepta credenciales en la URL', () => {
  for (const endpoint of ['no-es-url', 'ftp://ejemplo/judge', 'http://usuario:clave@ejemplo/judge']) {
    assert.throws(
      () => new HttpJudgeClient({ endpoint }),
      (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
    );
  }
  assert.throws(
    () => new HttpJudgeClient({ endpoint: 'http://127.0.0.1:1/judge', timeoutMs: 0 }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
});

test('judgeRequestBody omite cualquier campo sellado añadido por error', () => {
  const withSecrets = { ...input(), expected: 'SECRETO', negative: true, tags: ['x'] } as unknown as JudgeInput;
  const body = judgeRequestBody(withSecrets);
  assert.ok(body.includes('caseId'));
  assert.ok(body.includes('rubricDigest'));
  assert.ok(!body.includes('SECRETO'));
  assert.ok(!body.includes('negative'));
  assert.ok(!body.includes('tags'));
});
