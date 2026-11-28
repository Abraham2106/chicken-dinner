// Score compuesto: los pesos son código, no texto de prompt. Una señal
// ausente contamina el resultado: nunca se sustituye por cero.

import { DecisionError } from './errors.ts';

export interface CompoundInput {
  readonly values: Readonly<Record<string, number>>;
  readonly weights: Readonly<Record<string, number>>;
  readonly unavailable?: readonly string[];
}

export type CompoundResult =
  | { readonly status: 'ok'; readonly score: number; readonly used: readonly string[] }
  | { readonly status: 'unavailable'; readonly reasons: readonly string[] };

export function compoundScore(input: CompoundInput): CompoundResult {
  const keys = Object.keys(input.weights);
  if (keys.length === 0) throw new DecisionError('invalid_option', 'el score compuesto necesita pesos');

  // La configuración se valida antes de mirar las señales: unos pesos
  // inválidos no pueden disfrazarse de "señal ausente".
  let totalWeight = 0;
  for (const key of keys) {
    const weight = input.weights[key] ?? 0;
    if (!Number.isFinite(weight) || weight < 0) {
      throw new DecisionError('invalid_option', `peso inválido para ${key}`);
    }
    totalWeight += weight;
  }
  if (totalWeight <= 0) throw new DecisionError('invalid_option', 'la suma de pesos debe ser positiva');

  const missing = [...new Set([...(input.unavailable ?? []), ...keys.filter((key) => input.values[key] === undefined)])].sort();
  if (missing.length > 0) return { status: 'unavailable', reasons: missing };

  let weighted = 0;
  for (const key of keys) {
    const value = input.values[key] ?? 0;
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new DecisionError('invalid_answer', `valor inválido para ${key}`);
    }
    weighted += value * (input.weights[key] ?? 0);
  }
  return { status: 'ok', score: weighted / totalWeight, used: keys };
}
