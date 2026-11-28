// API pública de @chicken-dinner/decisions. Los fakes están en
// "@chicken-dinner/decisions/testing".

export {
  DECISION_ERROR_CODES,
  DecisionError,
  isDecisionError,
  type DecisionErrorCode,
  type DecisionErrorOptions,
} from './errors.ts';

export {
  VERDICT_LABELS,
  effectivePolicy,
  isAnswered,
  isUnavailable,
  isVerdictLabel,
  type Answer,
  type AnswerMap,
  type AnswerOf,
  type Answered,
  type ChoiceAnswer,
  type ChoiceQuestion,
  type Decider,
  type DecisionRequest,
  type FailPolicy,
  type JudgmentResult,
  type NoulAnswer,
  type NoulQuestion,
  type Question,
  type QuestionMap,
  type Risk,
  type ScoreAnswer,
  type ScoreQuestion,
  type SkippedAnswer,
  type UnknownAnswer,
  type Verdict,
  type VerdictLabel,
} from './types.ts';

export {
  TraceBuilder,
  emptyTrace,
  formatDecision,
  renderTrace,
  type Decision,
  type Trace,
  type TraceEntry,
} from './trace.ts';

export {
  DEFAULT_THRESHOLDS,
  RISK_THRESHOLDS,
  classifyProbability,
  thresholdsFor,
  type ProbabilityBand,
} from './thresholds.ts';

export { choiceProbability, probabilityOf, verdictFromAnswer, answeredProbability, describeAnswer } from './judgments.ts';
export { compoundScore, type CompoundInput, type CompoundResult } from './compound.ts';
export {
  evaluateTruthTable,
  type Condition,
  type FactValue,
  type TableResult,
  type TruthInput,
  type TruthRow,
} from './truth-table.ts';
export { fanOut, type FanOutOptions, type FanOutResult } from './fanout.ts';
export {
  GATE_THRESHOLDS,
  companionNoul,
  gateDecision,
  gateRows,
  screenWithNoul,
  shadowScreen,
  type CompanionOptions,
  type CompanionOutcome,
  type GateOptions,
  type GateResult,
  type ScreenItem,
  type ScreenOptions,
  type ScreenOutcome,
  type ShadowOptions,
  type ShadowReport,
} from './patterns.ts';
export {
  circuitBreaker,
  type BreakerOptions,
  type BreakerState,
  type CircuitDecider,
} from './breaker.ts';
export {
  DEFAULT_VERIFY_QUESTION,
  verifiedCascade,
  type CascadeHandoff,
  type CascadeOptions,
  type CascadeOutcome,
  type CascadeSend,
  type CascadeTier,
  type VerdictRecord,
} from './cascade.ts';
export {
  DECISIONS_PATH,
  SPRITES_GATEWAY_BASE,
  fetchTransport,
  resolveEndpoint,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RemoteAuth,
  type RemoteEndpoint,
} from './transport.ts';
export { DEFAULT_JEV_MODEL, createDecisionsDecider, type DecisionsClientOptions } from './adapter-decisions.ts';
