// Fan-out especulativo: todas las preguntas viajan en una sola request y el
// código decide después cuáles eran relevantes.

import { isDecisionError } from './errors.ts';
import { describeAnswer, probabilityOf } from './judgments.ts';
import { TraceBuilder } from './trace.ts';
import type { Trace } from './trace.ts';
import { isAnswered } from './types.ts';
import type { Answer, AnswerMap, Decider, DecisionRequest, JudgmentResult, QuestionMap } from './types.ts';

export interface FanOutOptions {
  readonly trace?: TraceBuilder;
}

export interface FanOutResult<Q extends QuestionMap> {
  readonly answers: AnswerMap<Q>;
  readonly unavailable: readonly string[];
  readonly trace: Trace;
}

function unavailableMap(keys: readonly string[], reason: string): AnswerMap {
  return Object.fromEntries(
    keys.map((key) => [key, { status: 'unknown', question: key, reason } satisfies JudgmentResult<Answer>]),
  ) as AnswerMap;
}

export async function fanOut<Q extends QuestionMap>(
  decider: Decider,
  request: DecisionRequest<Q>,
  options: FanOutOptions = {},
): Promise<FanOutResult<Q>> {
  const builder = options.trace ?? new TraceBuilder();
  const keys = Object.keys(request.questions);
  let raw: AnswerMap<Q>;
  try {
    raw = await decider.evaluate(request);
  } catch (error) {
    if (!isDecisionError(error)) throw error;
    for (const key of keys) builder.unavailable(key, 'unknown', error.message);
    return {
      answers: unavailableMap(keys, error.message) as AnswerMap<Q>,
      unavailable: keys,
      trace: builder.build(),
    };
  }

  const answers: Record<string, JudgmentResult<Answer>> = {};
  const unavailable: string[] = [];
  for (const key of keys) {
    const result = raw[key];
    if (result === undefined) {
      const reason = 'el Decider no devolvió esta pregunta';
      unavailable.push(key);
      builder.unavailable(key, 'unknown', reason);
      answers[key] = { status: 'unknown', question: key, reason };
      continue;
    }
    if (!isAnswered(result)) {
      unavailable.push(key);
      builder.unavailable(key, result.status, result.reason);
      answers[key] = result;
      continue;
    }
    try {
      const value = probabilityOf(result.answer);
      builder.judgment(key, value, describeAnswer(result.answer));
      answers[key] = result;
    } catch (error) {
      const reason = isDecisionError(error) ? error.message : 'respuesta inválida';
      unavailable.push(key);
      builder.unavailable(key, 'unknown', reason);
      answers[key] = { status: 'unknown', question: key, reason };
    }
  }
  return { answers: answers as AnswerMap<Q>, unavailable, trace: builder.build() };
}
