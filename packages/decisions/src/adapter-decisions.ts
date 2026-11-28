// Adapter del puerto Decider contra el endpoint Decisions de OpenRouter.
// Sin llaves en código ni en mensajes de error; en gateway no se envía
// Authorization y en modo token la credencial vive en la configuración inyectada.
// Documentación oficial:
// https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request.md
// https://openrouter.ai/docs/cookbook/evaluate-and-optimize/jev-verified-cascade.md
// https://openrouter.ai/docs/cookbook/building-agents/gate-tool-calls-with-jev.md
// https://docs.typesafe.ai/patterns/companion-noul.md

import { DecisionError, isDecisionError } from './errors.ts';
import { fetchTransport, resolveEndpoint } from './transport.ts';
import type { HttpResponse, HttpTransport, RemoteAuth } from './transport.ts';
import type {
  Answer,
  AnswerMap,
  ChoiceAnswer,
  Decider,
  DecisionRequest,
  JudgmentResult,
  NoulAnswer,
  Question,
  QuestionMap,
  ScoreAnswer,
} from './types.ts';

export const DEFAULT_JEV_MODEL = 'typesafe/jev-1.13';

export interface DecisionsClientOptions {
  readonly auth: RemoteAuth;
  readonly model?: string;
  readonly transport?: HttpTransport;
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : null;
}

function finiteUnit(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function wireQuestion(question: Question): JsonObject {
  switch (question.kind) {
    case 'noul': {
      const wire: JsonObject = { type: 'noul', instructions: question.instructions };
      const criteria: JsonObject = {};
      if (question.trueCriteria !== undefined) criteria['true'] = question.trueCriteria;
      if (question.falseCriteria !== undefined) criteria['false'] = question.falseCriteria;
      if (Object.keys(criteria).length > 0) wire['criteria'] = criteria;
      return wire;
    }
    case 'choice':
      return { type: 'choice', instructions: question.instructions, criteria: question.criteria };
    case 'score':
      return { type: 'score', instructions: question.instructions, criteria: question.criteria };
  }
}

function parseAnswer(key: string, questionKind: Question['kind'], raw: unknown): JudgmentResult<Answer> {
  const item = asObject(raw);
  if (item === null) {
    return { status: 'unknown', question: key, reason: 'respuesta ausente' };
  }
  if (item['type'] === 'refusal') {
    return { status: 'unknown', question: key, reason: 'el proveedor rechazó la pregunta' };
  }
  if (item['type'] !== questionKind) {
    return { status: 'unknown', question: key, reason: `tipo de respuesta inesperado: ${String(item['type'])}` };
  }
  if (questionKind === 'noul') {
    const probability = finiteUnit(item['noul']);
    if (probability === null) return { status: 'unknown', question: key, reason: 'noul fuera de [0, 1]' };
    const answer: NoulAnswer = { kind: 'noul', probability };
    return { status: 'answered', question: key, answer };
  }
  if (questionKind === 'choice') {
    const choice = item['choice'];
    const confidence = finiteUnit(item['confidence']);
    if (typeof choice !== 'string' || confidence === null) {
      return { status: 'unknown', question: key, reason: 'choice o confidence inválidos' };
    }
    const probabilities: Record<string, number> = {};
    const rawProbabilities = asObject(item['probabilities']);
    if (rawProbabilities !== null) {
      for (const [label, value] of Object.entries(rawProbabilities)) {
        const probability = finiteUnit(value);
        if (probability === null) {
          return { status: 'unknown', question: key, reason: `probabilidad inválida para ${label}` };
        }
        probabilities[label] = probability;
      }
    }
    const answer: ChoiceAnswer = { kind: 'choice', choice, confidence, probabilities };
    return { status: 'answered', question: key, answer };
  }
  const score = item['score'];
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return { status: 'unknown', question: key, reason: 'score no finito' };
  }
  const answer: ScoreAnswer = { kind: 'score', score };
  return { status: 'answered', question: key, answer };
}

export function createDecisionsDecider(options: DecisionsClientOptions): Decider {
  const transport = options.transport ?? fetchTransport();
  const model = options.model ?? DEFAULT_JEV_MODEL;
  const endpoint = resolveEndpoint(options.auth);

  return {
    async evaluate<Q extends QuestionMap>(request: DecisionRequest<Q>): Promise<AnswerMap<Q>> {
      const questions: Record<string, JsonObject> = {};
      for (const [key, question] of Object.entries(request.questions)) {
        questions[key] = wireQuestion(question);
      }
      const body = JSON.stringify({ model, state: request.state, questions });
      let response: HttpResponse;
      try {
        response = await transport({ method: 'POST', url: endpoint.url, headers: endpoint.headers, body });
      } catch (error) {
        // Una caída del transporte nunca es un juicio "no": se propaga como
        // error tipado sin copiar el mensaje (puede contener la credencial).
        if (isDecisionError(error)) throw error;
        throw new DecisionError('transport', 'fallo de transporte al llamar a Decisions', { cause: error });
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DecisionError('http', `Decisions ${response.status}`, { status: response.status });
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(response.body);
      } catch (cause) {
        throw new DecisionError('protocol', 'Decisions devolvió JSON inválido', { cause });
      }
      const envelope = asObject(parsed);
      const rawAnswers = envelope === null ? null : asObject(envelope['answers']);
      if (rawAnswers === null) throw new DecisionError('protocol', 'Decisions devolvió un envelope sin answers');

      const answers: Record<string, JudgmentResult<Answer>> = {};
      for (const [key, question] of Object.entries(request.questions)) {
        answers[key] = parseAnswer(key, question.kind, rawAnswers[key]);
      }
      return answers as AnswerMap<Q>;
    },
  };
}
