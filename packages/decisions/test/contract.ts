// Suite de contrato del Decider HTTP. Cualquier adapter que hable el endpoint
// Decisions debe pasarla igual: cada escenario arranca un servidor falso nuevo
// y lo cierra siempre, incluso cuando la aserción falla.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DecisionError } from '../src/errors.ts';
import type { DecisionErrorCode } from '../src/errors.ts';
import { choiceProbability } from '../src/judgments.ts';
import type {
  Answered,
  ChoiceQuestion,
  Decider,
  JudgmentResult,
  NoulQuestion,
  Question,
  ScoreQuestion,
  UnknownAnswer,
} from '../src/types.ts';
import { jsonResponse, answers } from './fakes/decisions-server.ts';
import type { DecisionsHandler, FakeDecisionsServer } from './fakes/decisions-server.ts';

export interface DecisionsHarness {
  readonly decider: Decider;
  readonly server: FakeDecisionsServer;
}

export type DecisionsFactory = (handler: DecisionsHandler) => Promise<DecisionsHarness>;

const NOUL: NoulQuestion = { kind: 'noul', instructions: '¿La evidencia es suficiente?' };
const CHOICE: ChoiceQuestion<'supported' | 'unsupported'> = {
  kind: 'choice',
  instructions: 'Emitir un veredicto',
  criteria: { supported: 'hay evidencia', unsupported: 'no la hay' },
};
const SCORE: ScoreQuestion = { kind: 'score', instructions: 'Puntuar la respuesta', criteria: ['claridad', 'rigor'] };

function expectAnswered<A>(result: JudgmentResult<A>, label: string): Answered<A> {
  if (result.status !== 'answered') assert.fail(`${label}: se esperaba answered, llegó ${result.status}`);
  return result;
}

function expectUnknown<A>(result: JudgmentResult<A>, label: string): UnknownAnswer {
  if (result.status !== 'unknown') assert.fail(`${label}: se esperaba unknown, llegó ${result.status}`);
  assert.ok(result.reason.length > 0, `${label}: reason no puede estar vacío`);
  assert.equal('answer' in result, false, `${label}: unknown nunca lleva answer`);
  return result;
}

async function expectError(
  promise: Promise<unknown>,
  code: DecisionErrorCode,
  label: string,
): Promise<DecisionError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof DecisionError, `${label}: se esperaba DecisionError, llegó ${String(caught)}`);
  assert.equal(caught.code, code, label);
  return caught;
}

export function runDeciderContract(label: string, factory: DecisionsFactory): void {
  describe(`contrato Decider HTTP (${label})`, () => {
    const scenario = (
      name: string,
      handler: DecisionsHandler,
      body: (harness: DecisionsHarness) => Promise<void>,
    ): void => {
      it(name, async () => {
        const harness = await factory(handler);
        try {
          await body(harness);
        } finally {
          await harness.server.close();
        }
      });
    };

    scenario('noul: probability finita en [0, 1]', () => answers({ q: { type: 'noul', noul: 0.73 } }), async ({ decider }) => {
      const result = await decider.evaluate({ state: { task: 'noul' }, questions: { q: NOUL } });
      const answered = expectAnswered(result.q, 'noul');
      assert.equal(answered.answer.kind, 'noul');
      assert.equal(answered.answer.probability, 0.73);
    });

    scenario('choice: choice, confidence y probabilities', () => answers({
      q: { type: 'choice', choice: 'supported', confidence: 0.8, probabilities: { supported: 0.8, unsupported: 0.2 } },
    }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: CHOICE } });
      const answered = expectAnswered(result.q, 'choice');
      assert.equal(answered.answer.kind, 'choice');
      assert.equal(answered.answer.choice, 'supported');
      assert.equal(answered.answer.confidence, 0.8);
      assert.deepEqual(answered.answer.probabilities, { supported: 0.8, unsupported: 0.2 });
    });

    scenario('choice sin probabilities: confidence como fallback', () => answers({
      q: { type: 'choice', choice: 'unsupported', confidence: 0.6 },
    }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: CHOICE } });
      const answered = expectAnswered(result.q, 'choice sin probabilities');
      assert.deepEqual(answered.answer.probabilities, {});
      assert.equal(choiceProbability(answered.answer), 0.6);
    });

    scenario('score: número finito', () => answers({ q: { type: 'score', score: 7.5 } }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: SCORE } });
      const answered = expectAnswered(result.q, 'score');
      assert.equal(answered.answer.kind, 'score');
      assert.equal(answered.answer.score, 7.5);
    });

    scenario('fan-out: varias preguntas en una sola request', () => answers({
      n: { type: 'noul', noul: 0.9 },
      c: { type: 'choice', choice: 'supported', confidence: 0.7 },
      s: { type: 'score', score: 4 },
    }), async ({ decider, server }) => {
      const result = await decider.evaluate({ state: {}, questions: { n: NOUL, c: CHOICE, s: SCORE } });
      assert.equal(expectAnswered(result.n, 'fan-out noul').answer.probability, 0.9);
      assert.equal(expectAnswered(result.c, 'fan-out choice').answer.choice, 'supported');
      assert.equal(expectAnswered(result.s, 'fan-out score').answer.score, 4);
      assert.equal(server.requests.length, 1);
      const request = server.requests[0];
      assert.ok(request);
      const wire = JSON.parse(request.body) as { questions: Record<string, unknown> };
      assert.deepEqual(Object.keys(wire.questions), ['n', 'c', 's']);
    });

    scenario('respuesta parcial: las preguntas ausentes son unknown', () => answers({
      n: { type: 'noul', noul: 0.5 },
    }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { n: NOUL, c: CHOICE, s: SCORE } });
      assert.equal(expectAnswered(result.n, 'parcial noul').answer.probability, 0.5);
      expectUnknown(result.c, 'parcial choice');
      expectUnknown(result.s, 'parcial score');
    });

    scenario('refusal: unknown, nunca probability 0', () => answers({ q: { type: 'refusal' } }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: NOUL } });
      const unknown = expectUnknown(result.q, 'refusal');
      assert.match(unknown.reason, /rechaz/i);
    });

    scenario('tipo de respuesta inesperado: unknown', () => answers({
      q: { type: 'choice', choice: 'supported', confidence: 0.5 },
    }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: NOUL } });
      expectUnknown(result.q, 'tipo inesperado');
    });

    scenario('tipo de respuesta ausente: unknown', () => answers({ q: { noul: 0.5 } }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: NOUL } });
      expectUnknown(result.q, 'tipo ausente');
    });

    const invalidCases: ReadonlyArray<{ name: string; question: Question; raw: unknown }> = [
      { name: 'noul mayor que 1', question: NOUL, raw: { type: 'noul', noul: 1.4 } },
      { name: 'noul negativo', question: NOUL, raw: { type: 'noul', noul: -0.1 } },
      { name: 'noul null (NaN/∞ serializados)', question: NOUL, raw: { type: 'noul', noul: null } },
      { name: 'noul como string', question: NOUL, raw: { type: 'noul', noul: '0.5' } },
      { name: 'choice sin confidence', question: CHOICE, raw: { type: 'choice', choice: 'supported' } },
      {
        name: 'choice con probabilidad inválida',
        question: CHOICE,
        raw: { type: 'choice', choice: 'supported', confidence: 0.7, probabilities: { supported: null } },
      },
      { name: 'score null (no finito)', question: SCORE, raw: { type: 'score', score: null } },
      { name: 'score como string', question: SCORE, raw: { type: 'score', score: '7' } },
    ];
    for (const entry of invalidCases) {
      scenario(`valor inválido: ${entry.name}`, () => answers({ q: entry.raw }), async ({ decider }) => {
        const result = await decider.evaluate({ state: {}, questions: { q: entry.question } });
        expectUnknown(result.q, entry.name);
      });
    }

    scenario('HTTP no-2xx: DecisionError(http) con status y sin filtrar el cuerpo', () => ({
      status: 500,
      body: '{"leaked_body_marker":"present"}',
    }), async ({ decider }) => {
      const error = await expectError(decider.evaluate({ state: {}, questions: { q: NOUL } }), 'http', 'http 500');
      assert.equal(error.status, 500);
      assert.match(error.message, /500/);
      assert.equal(error.message.includes('leaked_body_marker'), false);
    });

    scenario('2xx distinto de 200 se acepta', () => ({
      status: 201,
      body: JSON.stringify({ answers: { q: { type: 'noul', noul: 0.2 } } }),
    }), async ({ decider }) => {
      const result = await decider.evaluate({ state: {}, questions: { q: NOUL } });
      assert.equal(expectAnswered(result.q, '201').answer.probability, 0.2);
    });

    scenario('JSON roto: DecisionError(protocol)', () => ({
      status: 200,
      body: '{ "answers": ',
    }), async ({ decider }) => {
      await expectError(decider.evaluate({ state: {}, questions: { q: NOUL } }), 'protocol', 'json roto');
    });

    scenario('envelope sin answers: DecisionError(protocol)', () => jsonResponse(200, { model: 'x' }), async ({ decider }) => {
      await expectError(decider.evaluate({ state: {}, questions: { q: NOUL } }), 'protocol', 'sin answers');
    });

    scenario('envelope no objeto: DecisionError(protocol)', () => ({ status: 200, body: 'null' }), async ({ decider }) => {
      await expectError(decider.evaluate({ state: {}, questions: { q: NOUL } }), 'protocol', 'envelope null');
    });
  });
}
