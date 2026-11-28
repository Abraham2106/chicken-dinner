// Tests del transporte inyectable y del adapter HTTP. Toda comunicación va a
// un servidor node:http en 127.0.0.1 o a un transporte inyectado: cero red real.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DecisionError } from '../src/errors.ts';
import { DECISIONS_PATH, SPRITES_GATEWAY_BASE, fetchTransport, resolveEndpoint } from '../src/transport.ts';
import type { HttpRequest, HttpTransport } from '../src/transport.ts';
import { DEFAULT_JEV_MODEL, createDecisionsDecider } from '../src/adapter-decisions.ts';
import type { ChoiceQuestion, NoulQuestion, ScoreQuestion } from '../src/types.ts';
import { runDeciderContract } from './contract.ts';
import { answers, startFakeDecisionsServer } from './fakes/decisions-server.ts';

const TEST_TOKEN = 'test-token-not-a-secret';

const NOUL: NoulQuestion = {
  kind: 'noul',
  instructions: '¿La evidencia basta?',
  trueCriteria: 'fuentes verificables',
  falseCriteria: 'sólo opinión',
};
const CHOICE: ChoiceQuestion<'yes' | 'no'> = {
  kind: 'choice',
  instructions: 'Veredicto',
  criteria: { yes: 'aprobado', no: 'rechazado' },
};
const SCORE: ScoreQuestion = { kind: 'score', instructions: 'Calidad', criteria: ['rigor', 'claridad'] };

// Contrato tal como se pide: auth token apuntando al servidor falso.
// NOTA: hoy falla por el bug de src/transport.ts:65 documentado más abajo.
runDeciderContract('token + fetchTransport', async (handler) => {
  const server = await startFakeDecisionsServer(handler);
  try {
    const decider = createDecisionsDecider({
      auth: { kind: 'token', baseUrl: server.url, token: TEST_TOKEN },
      transport: fetchTransport(),
    });
    return { decider, server };
  } catch (error) {
    await server.close();
    throw error;
  }
});

// Mismo contrato por gateway con un transporte inyectado que reescribe la URL
// al servidor local. Valida el adapter completo sin depender del bug del path.
runDeciderContract('gateway + transporte inyectado loopback', async (handler) => {
  const server = await startFakeDecisionsServer(handler);
  const direct = fetchTransport();
  const localTransport: HttpTransport = (request) => direct({ ...request, url: `${server.url}/${DECISIONS_PATH}` });
  const decider = createDecisionsDecider({
    auth: { kind: 'gateway', provider: 'openrouter', connectionId: 'test-conn' },
    transport: localTransport,
  });
  return { decider, server };
});

describe('resolveEndpoint', () => {
  it('gateway: URL de Sprites con SOLO content-type, sin authorization', () => {
    const endpoint = resolveEndpoint({ kind: 'gateway', provider: 'openrouter', connectionId: 'conn-42' });
    assert.equal(endpoint.url, `${SPRITES_GATEWAY_BASE}/openrouter/conn-42/${DECISIONS_PATH}`);
    assert.deepEqual(Object.keys(endpoint.headers), ['content-type']);
    assert.equal(endpoint.headers['content-type'], 'application/json');
    assert.equal(endpoint.headers['authorization'], undefined);
    assert.equal(JSON.stringify(endpoint.headers).includes(TEST_TOKEN), false);
  });

  it('gateway: acepta un path explícito', () => {
    const endpoint = resolveEndpoint({ kind: 'gateway', provider: 'p', connectionId: 'c' }, 'api/alpha/other');
    assert.equal(endpoint.url, `${SPRITES_GATEWAY_BASE}/p/c/api/alpha/other`);
  });

  it('token: Bearer contra la URL base recortada, con content-type', () => {
    const endpoint = resolveEndpoint({ kind: 'token', baseUrl: 'https://example.test/base///', token: TEST_TOKEN }, '/v1');
    assert.equal(endpoint.url, 'https://example.test/base//v1');
    assert.equal(endpoint.headers['content-type'], 'application/json');
    assert.equal(endpoint.headers['authorization'], `Bearer ${TEST_TOKEN}`);
  });

  it('token con el path por defecto: <baseUrl>/api/alpha/decisions', () => {
    const endpoint = resolveEndpoint({ kind: 'token', baseUrl: 'http://127.0.0.1:9/', token: TEST_TOKEN });
    assert.equal(endpoint.url, `http://127.0.0.1:9/${DECISIONS_PATH}`);
    assert.equal(endpoint.headers['authorization'], `Bearer ${TEST_TOKEN}`);
  });

  it('segmentos inválidos, token vacío, baseUrl inválida y path inválido lanzan invalid_option', () => {
    const invalid: ReadonlyArray<() => unknown> = [
      () => resolveEndpoint({ kind: 'gateway', provider: 'bad/provider', connectionId: 'x' }),
      () => resolveEndpoint({ kind: 'gateway', provider: '', connectionId: 'x' }),
      () => resolveEndpoint({ kind: 'gateway', provider: 'x', connectionId: '../y' }),
      () => resolveEndpoint({ kind: 'gateway', provider: 'x', connectionId: 'a b' }),
      () => resolveEndpoint({ kind: 'token', baseUrl: 'https://x.test', token: '' }),
      () => resolveEndpoint({ kind: 'token', baseUrl: 'no es una url', token: TEST_TOKEN }, '/v1'),
      () => resolveEndpoint({ kind: 'token', baseUrl: 'https://x.test', token: TEST_TOKEN }, '../escape'),
    ];
    for (const bad of invalid) {
      assert.throws(bad, (error: unknown) => error instanceof DecisionError && error.code === 'invalid_option');
    }
  });
});

describe('fetchTransport', () => {
  it('reenvía método, cabeceras y cuerpo y devuelve estado y texto', async () => {
    let seen: { readonly url: string; readonly init: RequestInit | undefined } | undefined;
    const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), init };
      return new Response('{"ok":true}', { status: 202, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const transport = fetchTransport(fake);
    const request: HttpRequest = {
      method: 'POST',
      url: 'http://127.0.0.1:9/api/alpha/decisions',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TEST_TOKEN}` },
      body: '{"questions":{}}',
    };
    const response = await transport(request);
    assert.equal(response.status, 202);
    assert.equal(response.body, '{"ok":true}');
    assert.equal(seen?.url, request.url);
    assert.equal(seen?.init?.method, 'POST');
    assert.deepEqual(seen?.init?.headers, request.headers);
    assert.equal(seen?.init?.body, request.body);
  });

  it('una caída de red se convierte en DecisionError(transport) sin filtrar la credencial', async () => {
    const failing = fetchTransport((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await assert.rejects(
      failing({
        method: 'POST',
        url: `http://127.0.0.1:9/${DECISIONS_PATH}?token=${TEST_TOKEN}`,
        headers: { authorization: `Bearer ${TEST_TOKEN}` },
        body: '{}',
      }),
      (error: unknown) => {
        if (!(error instanceof DecisionError) || error.code !== 'transport') return false;
        return !error.message.includes(TEST_TOKEN) && !error.message.includes('fetch failed');
      },
    );
  });

  it('un transporte que lanza no se convierte en un juicio "no"', async () => {
    const decider = createDecisionsDecider({
      auth: { kind: 'gateway', provider: 'p', connectionId: 'c' },
      transport: async () => {
        throw new Error('caída del transporte');
      },
    });
    await assert.rejects(
      decider.evaluate({ state: {}, questions: { q: NOUL } }),
      (error: unknown) => error instanceof DecisionError && error.code === 'transport',
    );
  });

  it('valores no finitos serializados como null/string dan unknown, nunca 0', async () => {
    const transport: HttpTransport = async () => ({
      status: 200,
      body: JSON.stringify({
        answers: {
          n: { type: 'noul', noul: null },
          c: { type: 'choice', choice: 'yes', confidence: '0.9' },
          s: { type: 'score', score: 'Infinity' },
        },
      }),
    });
    const decider = createDecisionsDecider({
      auth: { kind: 'gateway', provider: 'p', connectionId: 'c' },
      transport,
    });
    const result = await decider.evaluate({ state: {}, questions: { n: NOUL, c: CHOICE, s: SCORE } });
    for (const [key, value] of Object.entries(result)) {
      assert.equal(value.status, 'unknown', key);
      assert.equal('answer' in value, false, key);
    }
  });
});

describe('cuerpo serializado por createDecisionsDecider', () => {
  it('incluye model/state/questions y la forma wire de los tres tipos', async () => {
    const server = await startFakeDecisionsServer(() => answers({}));
    try {
      const decider = createDecisionsDecider({
        auth: { kind: 'gateway', provider: 'p', connectionId: 'c' },
        model: 'fake/model-1',
        transport: (request) => fetchTransport()({ ...request, url: `${server.url}/${DECISIONS_PATH}` }),
      });
      await decider.evaluate({ state: { task: 'wire', n: 3 }, questions: { n: NOUL, c: CHOICE, s: SCORE } });
      const request = server.requests[0];
      assert.ok(request);
      assert.equal(request.method, 'POST');
      assert.equal(request.url, `${server.url}/${DECISIONS_PATH}`);
      assert.equal(request.headers['content-type'], 'application/json');
      assert.equal(request.headers['authorization'], undefined);
      const wire = JSON.parse(request.body) as {
        readonly model: string;
        readonly state: Record<string, unknown>;
        readonly questions: Record<string, Record<string, unknown>>;
      };
      assert.equal(wire.model, 'fake/model-1');
      assert.deepEqual(wire.state, { task: 'wire', n: 3 });
      assert.deepEqual(wire.questions['n'], {
        type: 'noul',
        instructions: NOUL.instructions,
        criteria: { true: NOUL.trueCriteria, false: NOUL.falseCriteria },
      });
      assert.deepEqual(wire.questions['c'], {
        type: 'choice',
        instructions: CHOICE.instructions,
        criteria: CHOICE.criteria,
      });
      assert.deepEqual(wire.questions['s'], {
        type: 'score',
        instructions: SCORE.instructions,
        criteria: SCORE.criteria,
      });
    } finally {
      await server.close();
    }
  });

  it('omite criteria en noul sin criterios y usa el modelo por defecto', async () => {
    const server = await startFakeDecisionsServer(() => answers({}));
    try {
      const decider = createDecisionsDecider({
        auth: { kind: 'gateway', provider: 'p', connectionId: 'c' },
        transport: (request) => fetchTransport()({ ...request, url: `${server.url}/${DECISIONS_PATH}` }),
      });
      await decider.evaluate({
        state: {},
        questions: { bare: { kind: 'noul', instructions: 'sin criterios' } },
      });
      const request = server.requests[0];
      assert.ok(request);
      const wire = JSON.parse(request.body) as {
        readonly model: string;
        readonly questions: Record<string, Record<string, unknown>>;
      };
      assert.equal(wire.model, DEFAULT_JEV_MODEL);
      assert.equal(DEFAULT_JEV_MODEL, 'typesafe/jev-1.13');
      assert.deepEqual(wire.questions['bare'], { type: 'noul', instructions: 'sin criterios' });
      assert.equal('criteria' in (wire.questions['bare'] ?? {}), false);
    } finally {
      await server.close();
    }
  });
});
