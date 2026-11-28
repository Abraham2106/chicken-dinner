// Suite de contrato reutilizable del cliente Jev (System One). Cada test usa
// un fixture fresco y lo libera al terminar. Los escenarios especiales se piden
// con scenarioState(); el servidor falso del los tests los interpreta.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isJevError } from '../src/errors.ts';
import type { RecordedJevRequest } from '../src/testing.ts';
import type { JsonObject, JevClient, JevDiagnostic, Questions, SystemOneRequest } from '../src/types.ts';

export interface JevFixture {
  client: JevClient;
  teardown(): Promise<void>;
  requests: readonly RecordedJevRequest[];
  diagnostics?: readonly JevDiagnostic[];
}

export type JevFixtureFactory = () => Promise<JevFixture>;

// Canal de control del contrato: viaja dentro de `state` y llega al manejador
// del servidor falso sin cambiar el puerto ni la forma del request.
export function scenarioState(scenario: string, value?: string): JsonObject {
  return { __jevTest: { scenario, ...(value === undefined ? {} : { value }) } };
}

const MEZCLA: Questions = {
  verificado: { type: 'noul', instructions: '¿El estado es válido?', criteria: { true: 'sí', false: 'no' } },
  categoria: { type: 'choice', instructions: 'Elige una categoría', criteria: { rojo: 'Rojo', verde: 'Verde', azul: 'Azul' } },
  calidad: { type: 'score', instructions: 'Puntúa la calidad', criteria: ['bajo', 'medio', 'alto'] },
};

const OPCION: Questions = {
  q: { type: 'choice', instructions: 'Elige', criteria: { a: 'A', b: 'B' } },
};

function pedido(state: JsonObject, questions: Questions = MEZCLA): SystemOneRequest {
  return { model: 'jev-latest', state, questions };
}

function fresh(make: JevFixtureFactory, run: (fixture: JevFixture) => Promise<void>): () => Promise<void> {
  return async () => {
    const fixture = await make();
    try {
      await run(fixture);
    } finally {
      await fixture.teardown();
    }
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => isJevError(error) && error.code === code);
}

export function runJevContract(label: string, make: JevFixtureFactory): void {
  describe(`contrato Jev: ${label}`, () => {
    it('mezcla noul/choice/score con la forma documentada de TypeSafe', fresh(make, async ({ client, requests }) => {
      const response = await client.systemOne(pedido({ caso: 'mezcla' }));

      const noul = response.answers['verificado'];
      assert.equal(noul?.kind, 'noul');
      if (noul?.kind === 'noul') {
        assert.ok(noul.pYes >= 0 && noul.pYes <= 1);
        assert.ok(noul.confidence === undefined || (noul.confidence >= 0 && noul.confidence <= 1));
      }

      const choice = response.answers['categoria'];
      assert.equal(choice?.kind, 'choice');
      if (choice?.kind === 'choice') {
        assert.ok(['rojo', 'verde', 'azul'].includes(choice.choice));
        assert.deepEqual(Object.keys(choice.probabilities).sort(), ['azul', 'rojo', 'verde']);
        for (const value of Object.values(choice.probabilities)) assert.ok(value >= 0 && value <= 1);
        assert.ok(choice.confidence >= 0 && choice.confidence <= 1);
      }

      const score = response.answers['calidad'];
      assert.equal(score?.kind, 'score');
      if (score?.kind === 'score') {
        assert.ok(score.score >= 0 && score.score <= 2);
        assert.deepEqual(Object.keys(score.probabilities).sort(), ['0', '1', '2']);
        for (const value of Object.values(score.probabilities)) assert.ok(value >= 0 && value <= 1);
        assert.deepEqual(Object.keys(score.legend).sort(), ['0', '1', '2']);
        assert.ok(score.confidence >= 0 && score.confidence <= 1);
      }

      assert.deepEqual(response.invalid, []);
      assert.equal(requests.length, 1);
    }));

    it('envía model/state/questions a /v1/systemone y expone el endpoint', fresh(make, async ({ client, requests }) => {
      const response = await client.systemOne(pedido({ caso: 'cuerpo' }));
      const recorded = requests[0];
      assert.ok(recorded);
      assert.equal(recorded.method, 'POST');
      assert.ok(recorded.path.endsWith('/v1/systemone') || recorded.path.endsWith('/api/v1/systemone'));

      const body = JSON.parse(recorded.body ?? '') as Record<string, unknown>;
      assert.equal(typeof body['model'], 'string');
      assert.ok('state' in body);
      assert.deepEqual(Object.keys(body['questions'] as object).sort(), ['calidad', 'categoria', 'verificado']);

      const { endpoint } = response;
      assert.ok(endpoint.baseUrl.length > 0);
      assert.ok(new URL(recorded.url).href.startsWith(endpoint.baseUrl));
      assert.ok(endpoint.systemOnePath.endsWith('/v1/systemone'));
      assert.ok(endpoint.gatewaySystemOnePath.endsWith('/v1/systemone') || endpoint.gatewaySystemOnePath.endsWith('/api/v1/systemone'));
      assert.ok(endpoint.modelsPath === null || endpoint.modelsPath.endsWith('/v1/models'));
    }));

    const casos = [
      { nombre: 'NaN', valor: 'NaN', razon: 'non_finite_probability' },
      { nombre: 'Infinity', valor: 'Infinity', razon: 'non_finite_probability' },
      { nombre: '-0.1', valor: '-0.1', razon: 'probability_out_of_range' },
      { nombre: '1.5', valor: '1.5', razon: 'probability_out_of_range' },
      { nombre: 'null', valor: 'null', razon: 'non_finite_probability' },
      { nombre: 'cadena', valor: '"0.5"', razon: 'non_finite_probability' },
      { nombre: 'clave ausente', valor: 'missing', razon: 'missing_probability' },
    ] as const;

    for (const caso of casos) {
      it(`probabilidad ${caso.nombre} => unknown e invalid, nunca 0 ni null`, fresh(make, async (fixture) => {
        const response = await fixture.client.systemOne(pedido(scenarioState('invalid_probability', caso.valor), OPCION));
        const answer = response.answers['q'];
        assert.equal(answer?.kind, 'unknown', `la probabilidad ${caso.nombre} debe ser unknown`);
        assert.ok(response.invalid.some((entry) => entry.question === 'q' && entry.reason === caso.razon));

        if (answer !== undefined && answer.kind !== 'unknown') {
          assert.fail('una probabilidad inválida nunca debe convertirse en respuesta válida');
        }
        const texto = JSON.stringify(response.answers);
        assert.equal(texto.includes('null'), false);
        assert.equal(texto.includes('"probabilities"'), false);
        assert.equal(texto.includes('"pYes"'), false);

        if (fixture.diagnostics !== undefined) {
          assert.ok(fixture.diagnostics.some((event) => event.kind === 'invalid_answer' && event.answer.question === 'q'));
        }
      }));
    }

    for (const status of [401, 429, 500] as const) {
      it(`HTTP ${status} => JevError http con status ${status}`, fresh(make, async ({ client, requests }) => {
        await assert.rejects(
          client.systemOne(pedido(scenarioState('http_error', String(status)))),
          (error: unknown) => isJevError(error, 'http') && error.status === status,
        );
        assert.equal(requests.length, 1);
      }));
    }

    it('JSON inválido => invalid_response', fresh(make, async ({ client }) => {
      await expectCode(client.systemOne(pedido(scenarioState('invalid_json'))), 'invalid_response');
    }));

    for (const escenario of ['missing_answer', 'wrong_type'] as const) {
      it(`respuesta malformada (${escenario}) => invalid_response, nunca unknown`, fresh(make, async ({ client }) => {
        await expectCode(client.systemOne(pedido(scenarioState(escenario), OPCION)), 'invalid_response');
      }));
    }

    for (const caso of [
      { escenario: 'estimate_request', nombre: 'request de más de 64k tokens' },
      { escenario: 'estimate_question', nombre: 'pregunta de más de 32k tokens' },
    ] as const) {
      it(`${caso.nombre} => limit_exceeded sin enviar nada`, fresh(make, async ({ client, requests }) => {
        await expectCode(client.systemOne(pedido(scenarioState(caso.escenario))), 'limit_exceeded');
        assert.equal(requests.length, 0);
      }));
    }

    it('listModels devuelve ModelInfo con releaseDate o unsupported', fresh(make, async ({ client, requests }) => {
      if (client.endpoint.modelsPath === null) {
        await expectCode(client.listModels(), 'unsupported');
        assert.equal(requests.length, 0);
        return;
      }
      const models = await client.listModels();
      assert.ok(models.length > 0);
      for (const model of models) {
        assert.equal(typeof model.name, 'string');
        assert.equal(typeof model.description, 'string');
        assert.match(model.releaseDate, /^\d{4}-\d{2}-\d{2}$/);
      }
      assert.equal(requests.length, 1);
      assert.ok(requests[0]?.path.endsWith('/v1/models'));
    }));

    it('número no finito en state => invalid_request antes de enviar', fresh(make, async ({ client, requests }) => {
      await expectCode(client.systemOne(pedido({ x: Number.NaN })), 'invalid_request');
      assert.equal(requests.length, 0);
    }));
  });
}
