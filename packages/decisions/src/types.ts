// Puertos y tipos del dominio. Un Decider juzga; el código decide.

export interface NoulQuestion {
  readonly kind: 'noul';
  readonly instructions: string;
  readonly trueCriteria?: string;
  readonly falseCriteria?: string;
}

export interface ChoiceQuestion<K extends string = string> {
  readonly kind: 'choice';
  readonly instructions: string;
  readonly criteria: Readonly<Record<K, string>>;
}

export interface ScoreQuestion {
  readonly kind: 'score';
  readonly instructions: string;
  readonly criteria: readonly string[];
}

export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;
export type QuestionMap = Readonly<Record<string, Question>>;

export interface NoulAnswer {
  readonly kind: 'noul';
  readonly probability: number;
}

export interface ChoiceAnswer<K extends string = string> {
  readonly kind: 'choice';
  readonly choice: K;
  readonly confidence: number;
  readonly probabilities: Readonly<Record<K, number>>;
}

export interface ScoreAnswer {
  readonly kind: 'score';
  readonly score: number;
  readonly confidence?: number;
  readonly probabilities?: Readonly<Record<string, number>>;
  readonly legend?: Readonly<Record<string, string>>;
}

export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type AnswerOf<Q extends Question> =
  Q extends NoulQuestion ? NoulAnswer :
  Q extends ChoiceQuestion<infer K> ? ChoiceAnswer<K> :
  Q extends ScoreQuestion ? ScoreAnswer :
  never;

export type Risk = 'low' | 'medium' | 'high' | 'critical';

export interface Thresholds {
  readonly yes: number;
  readonly no: number;
}

export type FailPolicy = 'fail-open' | 'fail-closed';

export interface Answered<A> {
  readonly status: 'answered';
  readonly question: string;
  readonly answer: A;
}

// Respuesta ausente, rechazada o mal formada. Nunca equivale a "no".
export interface UnknownAnswer {
  readonly status: 'unknown';
  readonly question: string;
  readonly reason: string;
}

// El circuito abierto omitió la llamada; la política decide cómo continuar.
export interface SkippedAnswer {
  readonly status: 'skipped';
  readonly question: string;
  readonly reason: string;
  readonly policy: FailPolicy;
}

export type JudgmentResult<A> = Answered<A> | UnknownAnswer | SkippedAnswer;
export type AnswerMap<Q extends QuestionMap = QuestionMap> = {
  readonly [K in keyof Q]: JudgmentResult<AnswerOf<Q[K]>>;
};

export interface DecisionRequest<Q extends QuestionMap = QuestionMap> {
  readonly state: Readonly<Record<string, unknown>>;
  readonly questions: Q;
  readonly model?: string;
}

// Puerto único: varias preguntas, una request. La implementación puede ser
// un fake, un adapter HTTP o un decorator (circuit breaker).
export interface Decider {
  evaluate<Q extends QuestionMap>(request: DecisionRequest<Q>): Promise<AnswerMap<Q>>;
}

export function isAnswered<A>(result: JudgmentResult<A>): result is Answered<A> {
  return result.status === 'answered';
}

export function isUnavailable<A>(result: JudgmentResult<A>): result is UnknownAnswer | SkippedAnswer {
  return result.status !== 'answered';
}

export function effectivePolicy<A>(result: JudgmentResult<A>, fallback: FailPolicy): FailPolicy {
  return result.status === 'skipped' ? result.policy : fallback;
}

export const VERDICT_LABELS = ['supported', 'unsupported', 'declined'] as const;
export type VerdictLabel = (typeof VERDICT_LABELS)[number];

export interface Verdict {
  readonly choice: VerdictLabel;
  readonly confidence: number;
  readonly probabilities: Readonly<Record<VerdictLabel, number>>;
}

export function isVerdictLabel(value: string): value is VerdictLabel {
  return value === 'supported' || value === 'unsupported' || value === 'declined';
}
