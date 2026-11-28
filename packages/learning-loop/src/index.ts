// API pública de @chicken-dinner/learning-loop. Los fakes y el reloj manual
// viven en "@chicken-dinner/learning-loop/testing".

export { LEARNING_LOOP_ERROR_CODES, LearningLoopError, asLearningLoopError, isLearningLoopError } from './errors.ts';
export type { LearningLoopErrorCode, LearningLoopErrorOptions } from './errors.ts';

export { CALIBRATIONS, CRITICALITIES } from './types.ts';
export type {
  AttemptInput,
  AttemptRecord,
  AttemptResult,
  Calibration,
  Card,
  CardInput,
  CardProgress,
  CardState,
  CardView,
  Clock,
  ClockInput,
  Criticality,
  CriticalityPolicy,
  GapReport,
  GapSample,
  LearningSession,
  RecallEvaluator,
  RecallEvaluatorInput,
  RecallEvaluatorResult,
  RecallPrompt,
  RevealResult,
  SessionSnapshot,
  SessionStateStore,
} from './types.ts';

export { createCard, cardView } from './card.ts';
export { normalizeAnswer, createExactEvaluator } from './evaluator.ts';
export { CRITICALITY_POLICIES, policyDigest, resolvePolicy } from './policy.ts';
export {
  applyAttempt,
  asClock,
  buildPrompt,
  buildReveal,
  canReveal,
  cardProgress,
  computeGap,
  createInitialState,
  describeAttempt,
  nextDue,
} from './engine.ts';
export { createMemoryLearningSession, createMemoryStateStore } from './session.ts';
export type { MemoryLearningSessionOptions } from './session.ts';
