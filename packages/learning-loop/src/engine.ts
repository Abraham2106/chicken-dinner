// Motor puro y determinista. Ninguna función lee reloj, red o almacenamiento:
// el adapter inyecta `now`, la evaluación ya viene decidida y cada transición
// devuelve un estado nuevo. La respuesta solo sale de `buildReveal`, detrás de
// la compuerta de evocación.

import { LearningLoopError } from './errors.ts';
import { assertBoolean, assertFiniteNumber, assertIso, assertNonEmpty } from './validate.ts';
import type {
  AttemptInput,
  AttemptRecord,
  AttemptResult,
  Card,
  CardProgress,
  CardState,
  Clock,
  ClockInput,
  CriticalityPolicy,
  GapReport,
  GapSample,
  RecallPrompt,
  RevealResult,
} from './types.ts';

/** Seis decimales estables: evita que 3/5 - 1/2 produzca ruido binario. */
function round(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

export function asClock(input?: ClockInput): Clock {
  if (input === undefined) return { now: (): string => new Date().toISOString() };
  if (typeof input === 'function') return { now: input };
  if (typeof input === 'object' && input !== null && typeof input.now === 'function') return input;
  throw new LearningLoopError('invalid_clock', 'clock debe ser un objeto con now() o una función');
}

/** Siguiente repaso: crecimiento exponencial acotado solo tras aciertos sin pistas. */
export function nextDue(now: string, correct: boolean, streak: number, policy: CriticalityPolicy): string {
  assertIso(now, 'now');
  assertBoolean(correct, 'correct');
  assertFiniteNumber(streak, 'streak', 0, 20);
  const base = correct ? policy.successIntervalMs : policy.retryIntervalMs;
  const exponent = correct ? Math.min(streak, 3) : 0;
  return new Date(Date.parse(now) + base * 2 ** exponent).toISOString();
}

export function createInitialState(card: Card, policy: CriticalityPolicy, now: string): CardState {
  assertIso(now, 'now');
  return Object.freeze({
    card,
    policy,
    attempts: Object.freeze([]),
    // Andamiaje completo al empezar: se retira con desempeño sostenido.
    hintLevel: card.hints.length,
    streak: 0,
    fades: 0,
    restores: 0,
    attemptsSinceReveal: 0,
    revealedAt: null,
    dueAt: now,
    mastered: false,
  });
}

export function computeGap(state: CardState): GapReport {
  const attempts = state.attempts;
  const samples: GapSample[] = [];
  let beliefSum = 0;
  let correctCount = 0;
  let believedKnown = 0;
  let believedKnownButFailed = 0;
  let recalledButDoubted = 0;

  for (const attempt of attempts) {
    beliefSum += attempt.confidence;
    if (attempt.correct) correctCount += 1;
    if (attempt.believedKnown) {
      believedKnown += 1;
      if (!attempt.correct) believedKnownButFailed += 1;
    } else if (attempt.correct) {
      recalledButDoubted += 1;
    }
    samples.push(
      Object.freeze({
        seq: attempt.seq,
        confidence: attempt.confidence,
        correct: attempt.correct,
        signedGap: round(attempt.confidence - (attempt.correct ? 1 : 0)),
      }),
    );
  }

  const total = attempts.length;
  const beliefMean = total === 0 ? 0 : round(beliefSum / total);
  const recallRate = total === 0 ? 0 : round(correctCount / total);
  const signedGap = total === 0 ? 0 : round(beliefMean - recallRate);
  const tolerance = state.policy.gapTolerance;
  const calibration = total === 0
    ? 'unmeasured'
    : signedGap > tolerance
      ? 'overconfident'
      : signedGap < -tolerance
        ? 'underconfident'
        : 'calibrated';
  const withinTolerance = total > 0 && calibration === 'calibrated';

  return Object.freeze({
    cardId: state.card.id,
    criticality: state.policy.criticality,
    attempts: total,
    beliefMean,
    recallRate,
    signedGap,
    absoluteGap: Math.abs(signedGap),
    calibration,
    tolerance,
    withinTolerance,
    believedKnown,
    believedKnownButFailed,
    recalledButDoubted,
    samples: Object.freeze(samples),
  });
}

function masteryReached(
  attempts: readonly AttemptRecord[],
  hintLevel: number,
  streak: number,
  gap: GapReport,
  policy: CriticalityPolicy,
): boolean {
  if (attempts.length < policy.masteryAttempts) return false;
  if (hintLevel !== 0) return false;
  if (streak < policy.masteryStreak) return false;
  const correct = attempts.filter((attempt) => attempt.correct).length;
  if (correct / attempts.length < policy.masteryRate) return false;
  if (policy.requireCalibration && !gap.withinTolerance) return false;
  return true;
}

/**
 * Aplica un intento ya evaluado. Acierto sin pista suma racha y, al cumplirla,
 * retira una pista; acierto con pista conserva el andamiaje; fallo lo restaura.
 */
export function applyAttempt(
  state: CardState,
  input: AttemptInput,
  correct: boolean,
  now: string,
): CardState {
  if (input.cardId !== state.card.id) {
    throw new LearningLoopError('invalid_attempt', 'el intento corresponde a otra tarjeta');
  }
  assertNonEmpty(input.recalled, 'recalled', 'invalid_attempt');
  assertFiniteNumber(input.confidence, 'confidence', 0, 1, 'invalid_attempt');
  assertBoolean(input.usedHint, 'usedHint', 'invalid_attempt');
  assertBoolean(correct, 'correct', 'invalid_evaluator_result');
  assertIso(now, 'now');

  const usedHint = input.usedHint;
  let hintLevel = state.hintLevel;
  let streak = 0;
  let fades = state.fades;
  let restores = state.restores;

  if (!correct) {
    hintLevel = Math.min(hintLevel + 1, state.card.hints.length);
    restores += 1;
  } else if (usedHint) {
    // Éxito con andamiaje: se conserva, no se retira.
    streak = 0;
  } else {
    streak = state.streak + 1;
    if (streak >= state.policy.fadeAfterStreak && hintLevel > 0) {
      hintLevel -= 1;
      fades += 1;
      streak = 0;
    }
  }

  const record: AttemptRecord = Object.freeze({
    seq: state.attempts.length + 1,
    cardId: state.card.id,
    confidence: input.confidence,
    correct,
    usedHint,
    hintLevel,
    at: now,
    believedKnown: input.confidence >= state.policy.beliefThreshold,
  });
  const attempts = Object.freeze([...state.attempts, record]);
  const dueAt = nextDue(now, correct, streak, state.policy);
  const candidate: CardState = Object.freeze({
    ...state,
    attempts,
    hintLevel,
    streak,
    fades,
    restores,
    attemptsSinceReveal: state.attemptsSinceReveal + 1,
    dueAt,
  });
  const gap = computeGap(candidate);
  return Object.freeze({
    ...candidate,
    mastered: masteryReached(attempts, hintLevel, streak, gap, state.policy),
  });
}

/** Compuerta de evocación: sin intentos desde el último revelado no hay respuesta. */
export function canReveal(state: CardState): boolean {
  return state.attempts.length >= state.policy.minRetrievalsBeforeReveal
    && state.attemptsSinceReveal >= state.policy.minRetrievalsBeforeReveal;
}

export function buildPrompt(state: CardState): RecallPrompt {
  const hints = Object.freeze(state.card.hints.slice(0, state.hintLevel));
  return Object.freeze({
    cardId: state.card.id,
    prompt: state.card.prompt,
    hints,
    hintLevel: state.hintLevel,
    attempts: state.attempts.length,
    retrievalsBeforeReveal: state.policy.minRetrievalsBeforeReveal,
    canReveal: canReveal(state),
    dueAt: state.dueAt,
    mastered: state.mastered,
  });
}

export function buildReveal(state: CardState, now: string): RevealResult {
  if (!canReveal(state)) {
    throw new LearningLoopError('recall_required', 'debe evocar antes de revelar la respuesta');
  }
  assertIso(now, 'now');
  return Object.freeze({
    cardId: state.card.id,
    answer: state.card.answer,
    accepted: state.card.accepted,
    attemptsUsed: state.attemptsSinceReveal,
    revealedAt: now,
    gap: computeGap(state),
  });
}

export function describeAttempt(state: CardState): AttemptResult {
  const last = state.attempts.at(-1);
  if (last === undefined) {
    throw new LearningLoopError('invalid_attempt', 'no hay intentos registrados');
  }
  return Object.freeze({
    cardId: last.cardId,
    seq: last.seq,
    correct: last.correct,
    confidence: last.confidence,
    usedHint: last.usedHint,
    hintLevel: state.hintLevel,
    streak: state.streak,
    fades: state.fades,
    restores: state.restores,
    canReveal: canReveal(state),
    dueAt: state.dueAt,
    mastered: state.mastered,
    at: last.at,
    gap: computeGap(state),
  });
}

export function cardProgress(state: CardState): CardProgress {
  return Object.freeze({
    cardId: state.card.id,
    prompt: state.card.prompt,
    hintLevel: state.hintLevel,
    attempts: state.attempts.length,
    attemptsSinceReveal: state.attemptsSinceReveal,
    dueAt: state.dueAt,
    mastered: state.mastered,
    gap: computeGap(state),
  });
}
