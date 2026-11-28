// API pública de @chicken-dinner/evals. Los fakes y el juez HTTP falso viven en
// "@chicken-dinner/evals/testing" para no mezclarlos con el código de producción.

export { EVALS_ERROR_CODES, EvalsError, asEvalsError, isEvalsError } from './errors.ts';
export type { EvalsErrorCode, EvalsErrorOptions } from './errors.ts';

export { FAILURE_LABELS, VERDICTS } from './types.ts';
export type {
  CaseError,
  CaseVerdict,
  CheckInput,
  CheckResult,
  CriterionScore,
  DeterministicCheck,
  DeterministicVerdict,
  EvalCase,
  EvalDeps,
  FailedCheck,
  FailureLabel,
  JudgeInput,
  JudgePort,
  JudgeResult,
  JudgeVerdict,
  ModelAttempt,
  ModelRequest,
  ModelRunner,
  PrecedenceVerdict,
  Rubric,
  RubricCriterion,
  RubricLevel,
  RubricSpec,
  SealedCaseView,
  SealedSuite,
  SuiteOptions,
  SuiteReport,
  SuiteSpec,
  Verdict,
  VerdictSource,
  WilsonInterval,
} from './types.ts';

export { canonicalJson, deepFreeze, sha256Hex, unique } from './util.ts';

export { DEFAULT_RUBRIC, assertRubric, createRubric, rubricDigest, weightedScore } from './rubric.ts';

export {
  assertCheckResult,
  containsText,
  equalsText,
  forbiddenText,
  makeCheck,
  matchesPattern,
  withinLength,
} from './checks.ts';
export type { CheckOptions, TextCheckOptions } from './checks.ts';

export { applyPrecedence, evaluateDeterministic } from './deterministic.ts';
export { evaluateJudge, validateJudgeResult } from './judge.ts';

export { DEFAULT_CONFIDENCE, normalQuantile, wilsonInterval } from './wilson.ts';

export { assertSeal, createSealedSuite, findCase, isSealed, sealedView, suiteDigest } from './sealed.ts';

export { createEvalRunner, errorCodes, evaluateCase, summarizeSuite } from './runner.ts';
export type { CaseEvalDeps, CaseEvaluationInput, EvalRunner } from './runner.ts';

export { HttpJudgeClient, judgeRequestBody } from './http.ts';
export type { HttpJudgeOptions } from './http.ts';
