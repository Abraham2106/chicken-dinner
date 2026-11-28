// Políticas por criticidad. Cuanta más criticidad, más evocaciones antes de
// revelar, más racha sin pistas para retirar andamiaje y más estrecha la
// tolerancia de la brecha creer/recordar.

import { LearningLoopError } from './errors.ts';
import { assertBoolean, assertFiniteNumber, assertInteger } from './validate.ts';
import { CRITICALITIES } from './types.ts';
import type { Criticality, CriticalityPolicy } from './types.ts';

function policy(value: CriticalityPolicy): CriticalityPolicy {
  return Object.freeze(value);
}

export const CRITICALITY_POLICIES: Readonly<Record<Criticality, CriticalityPolicy>> = Object.freeze({
  low: policy({
    criticality: 'low',
    minRetrievalsBeforeReveal: 1,
    fadeAfterStreak: 1,
    gapTolerance: 0.35,
    beliefThreshold: 0.7,
    masteryAttempts: 2,
    masteryStreak: 2,
    masteryRate: 0.75,
    requireCalibration: false,
    successIntervalMs: 86_400_000,
    retryIntervalMs: 600_000,
  }),
  medium: policy({
    criticality: 'medium',
    minRetrievalsBeforeReveal: 1,
    fadeAfterStreak: 2,
    gapTolerance: 0.25,
    beliefThreshold: 0.7,
    masteryAttempts: 3,
    masteryStreak: 2,
    masteryRate: 0.8,
    requireCalibration: false,
    successIntervalMs: 172_800_000,
    retryIntervalMs: 600_000,
  }),
  high: policy({
    criticality: 'high',
    minRetrievalsBeforeReveal: 2,
    fadeAfterStreak: 2,
    gapTolerance: 0.15,
    beliefThreshold: 0.7,
    masteryAttempts: 4,
    masteryStreak: 3,
    masteryRate: 0.85,
    requireCalibration: true,
    successIntervalMs: 259_200_000,
    retryIntervalMs: 300_000,
  }),
  critical: policy({
    criticality: 'critical',
    minRetrievalsBeforeReveal: 3,
    fadeAfterStreak: 3,
    gapTolerance: 0.08,
    beliefThreshold: 0.7,
    masteryAttempts: 5,
    masteryStreak: 3,
    masteryRate: 0.9,
    requireCalibration: true,
    successIntervalMs: 604_800_000,
    retryIntervalMs: 120_000,
  }),
});

/** Resuelve la política de una criticidad, con invalidación estricta de overrides. */
export function resolvePolicy(
  criticality: Criticality,
  overrides?: Partial<CriticalityPolicy>,
): CriticalityPolicy {
  if (!CRITICALITIES.some((item) => item === criticality)) {
    throw new LearningLoopError('invalid_option', 'criticalidad desconocida');
  }
  const base = CRITICALITY_POLICIES[criticality];
  const candidate: CriticalityPolicy = {
    criticality: overrides?.criticality ?? criticality,
    minRetrievalsBeforeReveal:
      overrides?.minRetrievalsBeforeReveal ?? base.minRetrievalsBeforeReveal,
    fadeAfterStreak: overrides?.fadeAfterStreak ?? base.fadeAfterStreak,
    gapTolerance: overrides?.gapTolerance ?? base.gapTolerance,
    beliefThreshold: overrides?.beliefThreshold ?? base.beliefThreshold,
    masteryAttempts: overrides?.masteryAttempts ?? base.masteryAttempts,
    masteryStreak: overrides?.masteryStreak ?? base.masteryStreak,
    masteryRate: overrides?.masteryRate ?? base.masteryRate,
    requireCalibration: overrides?.requireCalibration ?? base.requireCalibration,
    successIntervalMs: overrides?.successIntervalMs ?? base.successIntervalMs,
    retryIntervalMs: overrides?.retryIntervalMs ?? base.retryIntervalMs,
  };
  if (candidate.criticality !== criticality) {
    throw new LearningLoopError('invalid_option', 'el override no puede cambiar la criticalidad');
  }
  assertInteger(candidate.minRetrievalsBeforeReveal, 'minRetrievalsBeforeReveal', 1, 10);
  assertInteger(candidate.fadeAfterStreak, 'fadeAfterStreak', 1, 10);
  assertInteger(candidate.masteryAttempts, 'masteryAttempts', 1, 50);
  assertInteger(candidate.masteryStreak, 'masteryStreak', 1, 20);
  assertFiniteNumber(candidate.gapTolerance, 'gapTolerance', 0, 1);
  assertFiniteNumber(candidate.beliefThreshold, 'beliefThreshold', 0, 1);
  assertFiniteNumber(candidate.masteryRate, 'masteryRate', 0, 1);
  assertBoolean(candidate.requireCalibration, 'requireCalibration');
  assertFiniteNumber(candidate.successIntervalMs, 'successIntervalMs', 1, 1_000_000_000_000);
  assertFiniteNumber(candidate.retryIntervalMs, 'retryIntervalMs', 1, 1_000_000_000_000);
  return policy(candidate);
}

/** Las políticas son comparables sin depender del orden de las claves. */
export function policyDigest(value: CriticalityPolicy): string {
  const fields: readonly (string | number | boolean)[] = [
    value.criticality,
    value.minRetrievalsBeforeReveal,
    value.fadeAfterStreak,
    value.gapTolerance,
    value.beliefThreshold,
    value.masteryAttempts,
    value.masteryStreak,
    value.masteryRate,
    value.requireCalibration,
    value.successIntervalMs,
    value.retryIntervalMs,
  ];
  return fields.join('|');
}
