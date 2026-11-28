// Parser estricto de respuestas System One. Un valor de probabilidad no finito,
// ausente o fuera de [0,1] produce { kind: 'unknown' } y queda registrado; nunca
// se sustituye por 0 ni por null. Un fallo de la API (HTTP, JSON, uso, mapa de
// respuestas) se lanza como JevError y nunca se convierte en "no" ni en [].
// Docs: https://docs.typesafe.ai/primitives/noul.md
//       https://docs.typesafe.ai/primitives/choice.md
//       https://docs.typesafe.ai/primitives/score.md
//       https://docs.typesafe.ai/confidence.md

import { JevError } from './errors.ts';
import type {
  Answer,
  ChoiceQuestion,
  InvalidAnswer,
  InvalidReason,
  JsonValue,
  Question,
  ScoreQuestion,
  SystemOneRequest,
  SystemOneResponse,
  UnknownAnswer,
  Usage,
} from './types.ts';
import type { EndpointInfo } from './types.ts';

export type InvalidSink = (answer: InvalidAnswer) => void;

export interface ParseOptions {
  readonly modelFallback?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new JevError('invalid_response', message);
}

function probability(value: unknown): number | InvalidReason {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'non_finite_probability';
  if (value < 0 || value > 1) return 'probability_out_of_range';
  return value;
}

function probabilityMap(
  raw: unknown,
  keys: readonly string[],
): { values?: Readonly<Record<string, number>>; reason?: InvalidReason; detail?: string } {
  if (!isRecord(raw)) return { reason: 'invalid_probabilities', detail: 'probabilities no es un objeto' };
  const values: Record<string, number> = {};
  for (const key of keys) {
    if (!(key in raw)) return { reason: 'missing_probability', detail: `falta probabilities.${key}` };
    const value = probability(raw[key]);
    if (typeof value === 'string') return { reason: value, detail: `probabilities.${key} inválida` };
    values[key] = value;
  }
  return { values };
}

export function parseSystemOneResponse(
  raw: unknown,
  request: SystemOneRequest,
  record: InvalidSink,
  endpoint: EndpointInfo,
  options: ParseOptions = {},
): SystemOneResponse {
  if (!isRecord(raw)) fail('respuesta no es un objeto');
  const answersRaw = raw['answers'];
  if (!isRecord(answersRaw)) fail('answers no es un objeto');
  const usageRaw = raw['usage'];
  if (!isRecord(usageRaw)) fail('usage no es un objeto');
  const inputTokens = usageRaw['input_tokens'];
  const outputTokens = usageRaw['output_tokens'];
  if (typeof inputTokens !== 'number' || !Number.isInteger(inputTokens) || inputTokens < 0) fail('usage.input_tokens inválido');
  if (typeof outputTokens !== 'number' || !Number.isInteger(outputTokens) || outputTokens < 0) fail('usage.output_tokens inválido');
  const model = typeof raw['model'] === 'string' && raw['model'].length > 0
    ? raw['model']
    : options.modelFallback;
  if (model === undefined) fail('model ausente o inválido');
  const cost = usageRaw['cost'];
  const usage: Usage = typeof cost === 'number' && Number.isFinite(cost)
    ? { inputTokens, outputTokens, cost }
    : { inputTokens, outputTokens };

  const invalid: InvalidAnswer[] = [];
  const answers: Record<string, Answer> = {};
  for (const [name, question] of Object.entries(request.questions)) {
    const answer = parseAnswer(name, question, answersRaw[name], record, invalid);
    answers[name] = answer;
  }

  const response: SystemOneResponse = { model, answers, invalid, usage, endpoint };
  if (typeof raw['id'] === 'string') Object.assign(response, { id: raw['id'] });
  if (typeof raw['provider'] === 'string') Object.assign(response, { provider: raw['provider'] });
  return response;
}

function parseAnswer(
  name: string,
  question: Question,
  raw: unknown,
  record: InvalidSink,
  invalid: InvalidAnswer[],
): Answer {
  const observedType = isRecord(raw) && typeof raw['type'] === 'string' ? raw['type'] : undefined;
  const unknown = (reason: InvalidReason, detail: string): UnknownAnswer => {
    const entry: InvalidAnswer = { question: name, reason, detail, ...(observedType === undefined ? {} : { observedType }) };
    invalid.push(entry);
    record(entry);
    return { kind: 'unknown', ...entry };
  };
  if (!isRecord(raw)) fail(`falta la respuesta para la pregunta ${name} o no es un objeto`);
  if (raw['type'] !== question.type) fail(`respuesta de ${name} con type distinto al de la pregunta`);

  if (question.type === 'noul') return parseNoul(name, raw, unknown);
  if (question.type === 'choice') return parseChoice(name, question, raw, unknown);
  return parseScore(name, question, raw, unknown);
}

function parseNoul(
  name: string,
  raw: Record<string, unknown>,
  unknown: (reason: InvalidReason, detail: string) => UnknownAnswer,
): Answer {
  const pYes = probability(raw['noul']);
  if (typeof pYes === 'string') return unknown(pYes, 'noul inválido');
  if ('confidence' in raw && raw['confidence'] !== undefined) {
    const confidence = probability(raw['confidence']);
    if (typeof confidence === 'string') return unknown('invalid_confidence', 'confidence inválida');
    return { kind: 'noul', question: name, pYes, confidence };
  }
  return { kind: 'noul', question: name, pYes };
}

function parseChoice(
  name: string,
  question: ChoiceQuestion,
  raw: Record<string, unknown>,
  unknown: (reason: InvalidReason, detail: string) => UnknownAnswer,
): Answer {
  const choice = raw['choice'];
  if (typeof choice !== 'string' || choice.length === 0) return unknown('invalid_choice', 'choice no es una cadena no vacía');
  if (!(choice in question.criteria)) return unknown('unknown_choice', `choice ${choice} no estaba en criteria`);
  const keys = Object.keys(question.criteria);
  const probabilities = probabilityMap(raw['probabilities'], keys);
  if (probabilities.reason !== undefined) return unknown(probabilities.reason, probabilities.detail ?? 'probabilities inválidas');
  const confidence = probability(raw['confidence']);
  if (typeof confidence === 'string') return unknown('invalid_confidence', 'confidence inválida');
  return { kind: 'choice', question: name, choice, probabilities: probabilities.values!, confidence };
}

function parseScore(
  name: string,
  question: ScoreQuestion,
  raw: Record<string, unknown>,
  unknown: (reason: InvalidReason, detail: string) => UnknownAnswer,
): Answer {
  const score = raw['score'];
  const top = question.criteria.length - 1;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > Math.max(0, top)) {
    return unknown('invalid_score', 'score no es finito o está fuera de la escala');
  }
  if (!isRecord(raw['legend'])) return unknown('missing_field', 'legend no es un objeto');
  const keys = question.criteria.map((_, index) => String(index));
  const probabilities = probabilityMap(raw['probabilities'], keys);
  if (probabilities.reason !== undefined) return unknown(probabilities.reason, probabilities.detail ?? 'probabilities inválidas');
  const confidence = probability(raw['confidence']);
  if (typeof confidence === 'string') return unknown('invalid_confidence', 'confidence inválida');
  const legend: Record<string, JsonValue> = {};
  for (const key of keys) {
    const value = raw['legend'][key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null || isRecord(value) || Array.isArray(value)) {
      legend[key] = value as JsonValue;
    }
  }
  return { kind: 'score', question: name, score, probabilities: probabilities.values!, confidence, legend };
}
