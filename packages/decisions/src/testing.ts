// Fakes del puerto Decider para tests. Reproducen la forma de las respuestas
// documentadas sin tocar la red. Exportado como "@chicken-dinner/decisions/testing".

import { DecisionError } from './errors.ts';
import type {
  Answer,
  AnswerMap,
  ChoiceAnswer,
  Decider,
  DecisionRequest,
  FailPolicy,
  JudgmentResult,
  NoulAnswer,
  QuestionMap,
  ScoreAnswer,
  SkippedAnswer,
  UnknownAnswer,
} from './types.ts';

export interface FakeDecider extends Decider {
  readonly calls: number;
  readonly requests: readonly DecisionRequest[];
}

export function fakeDecider(
  handler: (request: DecisionRequest) => AnswerMap | Promise<AnswerMap>,
): FakeDecider {
  const requests: DecisionRequest[] = [];
  return {
    async evaluate<Q extends QuestionMap>(request: DecisionRequest<Q>): Promise<AnswerMap<Q>> {
      const untyped = request as unknown as DecisionRequest;
      requests.push(untyped);
      const result = await handler(untyped);
      return result as AnswerMap<Q>;
    },
    get calls(): number {
      return requests.length;
    },
    get requests(): readonly DecisionRequest[] {
      return [...requests];
    },
  };
}

export function scriptedDecider(script: readonly (AnswerMap | Error)[]): FakeDecider {
  let index = 0;
  return fakeDecider(() => {
    const entry = script[index];
    index += 1;
    if (entry === undefined) throw new DecisionError('unavailable', 'guion de Decider agotado');
    if (entry instanceof Error) throw entry;
    return entry;
  });
}

export function noulResult(question: string, probability: number): JudgmentResult<NoulAnswer> {
  return { status: 'answered', question, answer: { kind: 'noul', probability } };
}

export function choiceResult<K extends string>(
  question: string,
  choice: K,
  confidence: number,
  probabilities?: Readonly<Record<K, number>>,
): JudgmentResult<ChoiceAnswer<K>> {
  return {
    status: 'answered',
    question,
    answer: { kind: 'choice', choice, confidence, probabilities: probabilities ?? { [choice]: confidence } as Record<K, number> },
  };
}

export function scoreResult(question: string, score: number): JudgmentResult<ScoreAnswer> {
  return { status: 'answered', question, answer: { kind: 'score', score } };
}

export function unknownResult(question: string, reason: string): UnknownAnswer {
  return { status: 'unknown', question, reason };
}

export function skippedResult(question: string, policy: FailPolicy, reason = 'circuit-open'): SkippedAnswer {
  return { status: 'skipped', question, reason, policy };
}

export function answersFrom(answers: Readonly<Record<string, JudgmentResult<Answer>>>): AnswerMap {
  return answers as AnswerMap;
}
