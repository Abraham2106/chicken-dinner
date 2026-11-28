// Umbrales que escalan con el riesgo. La banda media tiene salida propia:
// nunca se redondea a "sí" ni a "no".

import { DecisionError } from './errors.ts';
import type { Risk, Thresholds } from './types.ts';

export const DEFAULT_THRESHOLDS: Thresholds = { yes: 0.7, no: 0.3 };

export const RISK_THRESHOLDS: Readonly<Record<Risk, Thresholds>> = {
  low: { yes: 0.6, no: 0.4 },
  medium: { yes: 0.7, no: 0.3 },
  high: { yes: 0.85, no: 0.15 },
  critical: { yes: 0.95, no: 0.05 },
};

export type ProbabilityBand = 'yes' | 'no' | 'middle';

function assertUnit(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new DecisionError('invalid_option', `${name} debe ser un número finito en [0, 1]`);
  }
}

export function thresholdsFor(risk: Risk = 'medium', overrides: Partial<Thresholds> = {}): Thresholds {
  const base = RISK_THRESHOLDS[risk];
  if (base === undefined) throw new DecisionError('invalid_option', `riesgo desconocido: ${risk}`);
  const yes = overrides.yes ?? base.yes;
  const no = overrides.no ?? base.no;
  assertUnit(yes, 'yes');
  assertUnit(no, 'no');
  if (yes <= no) throw new DecisionError('invalid_option', 'yes debe ser mayor que no');
  return { yes, no };
}

export function classifyProbability(value: number, thresholds: Thresholds): ProbabilityBand {
  assertUnit(value, 'probability');
  assertUnit(thresholds.yes, 'yes');
  assertUnit(thresholds.no, 'no');
  if (value > thresholds.yes) return 'yes';
  if (value < thresholds.no) return 'no';
  return 'middle';
}
