// Tests del cliente Jev contra servidores falsos en 127.0.0.1: sin red real.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createJevClient } from '../src/client.ts';
import { isJevError } from '../src/errors.ts';
import type { TokenEstimator } from '../src/limits.ts';
import {
  defaultModelsBody,
  defaultSystemOneBody,
  recordingTransport,
  startFakeJevServer,
  type FakeJevServer,
  type FakeReply,
  type RecordedJevRequest,
} from '../src/testing.ts';
import { JEV_ENDPOINTS, SPRITES_GATEWAY_BASE, type HttpTransport } from '../src/transport.ts';
import type { JevDiagnostic, Questions } from '../src/types.ts';
import type { JevFixture } from './contract.ts';
import { runJevContract, scenarioState } from './contract.ts';

const TOKEN = 'token-de-prueba';

type Provider = 'typesafe' | 'openrouter' | 'ollama';

const PREGUNTA_CHOICE: Questions = {
  q: { type: 'choice', instructions: 'Elige', criteria: { a: 'A', b: 'B' } },
};
const PREGUNTA_NOUL: Questions = {
  q: { type: 'noul', instructions: '¿Es correcto?' },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scenarioFrom(body: unknown): { scenario: string; value: string | undefined } {
  if (!isRecord(body)) return { scenario: 'ok', value: undefined };
  const state = body['state'];
  if (!isRecord(state)) return { scenario: 'ok', value: undefined };
  const marker = state['__jevTest'];
  if (!isRecord(marker) || typeof marker['scenario'] !== 'string') return { scenario: 'ok', value: undefined };
  const value = marker['value'];
  return { scenario: marker['scenario'], value: typeof value === 'string' ? value : undefined };
}

function cuerpoConProbabilidadInvalida(valor: string | undefined): Record<string, unknown> {
  const probabilities: Record<string, unknown> = { a: 0.7, b: 0.3 };
  switch (valor) {
    case 'NaN': probabilities['b'] = Number.NaN; break;
    case 'Infinity': probabilities['b'] = Number.POSITIVE_INFINITY; break;
    case '-0.1': probabilities['b'] = -0.1; break;
    case '1.5': probabilities['b'] = 1.5; break;
    case 'null': probabilities['b'] = null; break;
    case '"0.5"': probabilities['b'] = '0.5'; break;
    case 'missing': delete probabilities['b']; break;
    default: probabilities['b'] = Number.NaN;
  }
  return {
    model: 'jev-latest',
    answers: { q: { type: 'choice', choice: 'a', probabilities, confidence: 0.9 } },
    usage: { input_tokens: 10, output_tokens: 2 },
  };
}

// El manejador construye las respuestas a partir del cuerpo capturado: usa las
// claves de criteria y el número de niveles de score que envió el cliente.
function systemOneReply(body: unknown): FakeReply {
  const { scenario, value } = scenarioFrom(body);
  if (scenario === 'http_error') return { status: Number(value ?? 500), body: { error: 'fallo simulado' } };
  if (scenario === 'invalid_json') return { body: '{ "answers": ' };
  if (scenario === 'invalid_probability') return { body: cuerpoConProbabilidadInvalida(value) };
  if (scenario === 'missing_answer') {
    return { body: { model: 'jev-latest', answers: {}, usage: { input_tokens: 10, output_tokens: 2 } } };
  }
  if (scenario === 'wrong_type') {
    return { body: { model: 'jev-latest', answers: { q: { type: 'noul', noul: 0.5 } }, usage: { input_tokens: 10, output_tokens: 2 } } };
  }
  return { body: defaultSystemOneBody(body) };
}

function modelsReply(): FakeReply {
  return { body: defaultModelsBody() };
}

const estimateTokens: TokenEstimator = (value) => {
  if (!isRecord(value)) return 1;
  const { scenario } = scenarioFrom(value);
  if (scenario === 'estimate_request') return 70_000;
  if (scenario === 'estimate_question' && !('model' in value)) return 33_000;
  return 1;
};

async function makeFixture(provider: Provider): Promise<JevFixture> {
  const server = await startFakeJevServer({ systemOne: systemOneReply, models: modelsReply });
  const diagnostics: JevDiagnostic[] = [];
  const client = createJevClient({
    provider,
    auth: { kind: 'token', token: TOKEN },
    endpoint: { baseUrl: server.baseUrl },
    transport: server.transport,
    estimateTokens,
    onDiagnostic: (event) => { diagnostics.push(event); },
  });
  return {
    client,
    requests: server.requests,
    diagnostics,
    teardown: () => server.close(),
  };
}

interface GatewayObserved {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

// Reescribe solo host y protocolo; conserva el path completo del gateway para
// poder comprobar la URL original antes de llegar al servidor falso.
async function gatewayFixture(
  provider: 'typesafe' | 'openrouter',
  connectionId: string,
  server: FakeJevServer,
): Promise<{ client: ReturnType<typeof createJevClient>; observed: readonly GatewayObserved[] }> {
  const observed: GatewayObserved[] = [];
  const transport: HttpTransport = async (request) => {
    observed.push({ url: request.url.toString(), headers: { ...request.headers } });
    const rewritten = new URL(request.url.toString());
    rewritten.protocol = 'http:';
    rewritten.host = new URL(server.baseUrl).host;
    return server.transport({ ...request, url: rewritten });
  };
  const client = createJevClient({ provider, auth: { kind: 'gateway', connectionId }, transport });
  return { client, observed };
}

runJevContract('typesafe directo', () => makeFixture('typesafe'));
runJevContract('openrouter', () => makeFixture('openrouter'));
runJevContract('ollama', () => makeFixture('ollama'));

describe('detalles del transporte y diagnósticos', () => {
  it('gateway de Sprites para typesafe conserva el path y no envía Authorization', async () => {
    const server = await startFakeJevServer({ systemOne: systemOneReply });
    try {
      const { client, observed } = await gatewayFixture('typesafe', 'conn-1', server);
      const response = await client.systemOne({ model: 'jev-latest', state: { caso: 'gateway' }, questions: PREGUNTA_CHOICE });
      assert.equal(response.answers['q']?.kind, 'choice');
      assert.equal(observed[0]?.url, `${SPRITES_GATEWAY_BASE}/typesafe/conn-1/v1/systemone`);
      assert.equal(observed[0]?.headers['authorization'], undefined);
      assert.equal(server.requests[0]?.headers['authorization'], undefined);
      assert.ok(server.requests[0]?.path.endsWith('/v1/systemone'));
    } finally {
      await server.close();
    }
  });

  it('gateway de Sprites para openrouter usa /v1/systemone (sin /api) y sin Authorization', async () => {
    const server = await startFakeJevServer({ systemOne: systemOneReply });
    try {
      const { client, observed } = await gatewayFixture('openrouter', 'conn-1', server);
      await client.systemOne({ model: 'jev-latest', state: { caso: 'gateway' }, questions: PREGUNTA_CHOICE });
      assert.equal(observed[0]?.url, `${SPRITES_GATEWAY_BASE}/openrouter/conn-1/v1/systemone`);
      assert.equal(observed[0]?.headers['authorization'], undefined);
      assert.equal(server.requests[0]?.headers['authorization'], undefined);
      assert.ok(server.requests[0]?.path.endsWith('/openrouter/conn-1/v1/systemone'));
    } finally {
      await server.close();
    }
  });

  it('recordingTransport comprueba el path /v1/systemone del gateway openrouter', async () => {
    const captured = recordingTransport(async (request) => {
      const body = JSON.parse(request.body ?? '{}') as unknown;
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(defaultSystemOneBody(body)) };
    });
    const client = createJevClient({
      provider: 'openrouter',
      auth: { kind: 'gateway', connectionId: 'conn-1' },
      transport: captured.transport,
    });
    const response = await client.systemOne({ model: 'jev-latest', state: {}, questions: PREGUNTA_CHOICE });
    assert.equal(response.answers['q']?.kind, 'choice');
    assert.equal(client.endpoint.gatewaySystemOnePath, '/v1/systemone');
    assert.equal(new URL(captured.requests[0]?.url ?? '').pathname, '/v1/gateway/openrouter/conn-1/v1/systemone');
    assert.equal(captured.requests[0]?.path, '/v1/gateway/openrouter/conn-1/v1/systemone');
    assert.equal(captured.requests[0]?.headers['authorization'], undefined);
  });

  it('JEV_ENDPOINTS registra la base URL de typesafe, openrouter, ollama y gemini', () => {
    assert.equal(JEV_ENDPOINTS.typesafe.baseUrl, 'https://api.typesafe.ai');
    assert.equal(JEV_ENDPOINTS.openrouter.baseUrl, 'https://openrouter.ai/api');
    assert.equal(JEV_ENDPOINTS.ollama.baseUrl, 'https://ollama.com');
    assert.equal(JEV_ENDPOINTS.gemini.baseUrl, 'https://generativelanguage.googleapis.com');
  });

  it('onDiagnostic recibe eventos request e invalid_answer', async () => {
    const fixture = await makeFixture('typesafe');
    try {
      await fixture.client.systemOne({
        model: 'jev-latest',
        state: scenarioState('invalid_probability', 'NaN'),
        questions: PREGUNTA_CHOICE,
      });
      assert.ok(fixture.diagnostics?.some((event) => event.kind === 'request'));
      assert.ok(fixture.diagnostics?.some((event) => event.kind === 'invalid_answer'));
    } finally {
      await fixture.teardown();
    }
  });

  it('el token no aparece nunca en errores ni en diagnostics', async () => {
    const server = await startFakeJevServer({ systemOne: systemOneReply });
    const diagnostics: JevDiagnostic[] = [];
    const client = createJevClient({
      auth: { kind: 'token', token: TOKEN },
      endpoint: { baseUrl: server.baseUrl },
      transport: server.transport,
      estimateTokens,
      onDiagnostic: (event) => { diagnostics.push(event); },
    });
    try {
      await assert.rejects(
        client.systemOne({ model: 'jev-latest', state: scenarioState('http_error', '500'), questions: PREGUNTA_NOUL }),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.equal(message.includes(TOKEN), false);
          return isJevError(error, 'http');
        },
      );
      const response = await client.systemOne({
        model: 'jev-latest',
        state: scenarioState('invalid_probability', 'null'),
        questions: PREGUNTA_CHOICE,
      });
      assert.equal(response.answers['q']?.kind, 'unknown');
      assert.equal(JSON.stringify({ diagnostics, response }).includes(TOKEN), false);
      assert.ok(diagnostics.some((event) => event.kind === 'invalid_answer'));
    } finally {
      await server.close();
    }
  });

  it('longContext eleva las cotas locales a 262k y envía la cabecera', async () => {
    const diagnostics: JevDiagnostic[] = [];
    const captura = recordingTransport(async (request) => {
      const body = JSON.parse(request.body ?? '{}') as unknown;
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(defaultSystemOneBody(body)) };
    });
    const client = createJevClient({
      auth: { kind: 'token', token: TOKEN },
      transport: captura.transport,
      estimateTokens,
      onDiagnostic: (event) => { diagnostics.push(event); },
    });
    const response = await client.systemOne({
      model: 'jev-latest',
      state: scenarioState('estimate_request'),
      questions: PREGUNTA_CHOICE,
      longContext: true,
    });
    assert.equal(response.answers['q']?.kind, 'choice');
    assert.equal(captura.requests[0]?.headers['typesafe-danger-zone-long-context'], 'true');
    const evento = diagnostics.find((entry) => entry.kind === 'request');
    assert.equal(evento?.kind === 'request' ? evento.requestTokens : 0, 70_000);
  });

  it('proveedor y connectionId con .. se rechazan antes de componer la URL', () => {
    assert.throws(
      () => createJevClient({ provider: '..', auth: { kind: 'gateway', connectionId: 'conn-1' } }),
      (error: unknown) => isJevError(error, 'invalid_option'),
    );
    assert.throws(
      () => createJevClient({ provider: 'typesafe', auth: { kind: 'gateway', connectionId: '..' } }),
      (error: unknown) => isJevError(error, 'invalid_option'),
    );
    assert.throws(
      () => createJevClient({ auth: { kind: 'token', token: '' } }),
      (error: unknown) => isJevError(error, 'invalid_option'),
    );
  });
});
