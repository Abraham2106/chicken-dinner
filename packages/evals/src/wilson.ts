// Intervalo de confianza de Wilson para una proporción binomial. Matemáticas
// propias: ninguna dependencia estadística. La cuantil normal se aproxima con
// la fórmula racional de Acklam (precisión ~1e-9 en la cola central, más que
// suficiente para un nivel de confianza de 0.90, 0.95 o 0.99).
// Referencia: https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval

import { EvalsError } from './errors.ts';
import type { WilsonInterval } from './types.ts';
import { requireFinite } from './util.ts';

const A = [
  -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
  1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0,
] as const;
const B = [
  -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
  6.680131188771972e1, -1.328068155288572e1,
] as const;
const C = [
  -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0,
  -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0,
] as const;
const D = [
  7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0,
] as const;

/** Cuantil de la normal estándar: P(Z ≤ x) = p. */
export function normalQuantile(p: number): number {
  const value = requireFinite(p, 'p');
  if (value <= 0 || value >= 1) {
    throw new EvalsError('invalid_option', 'p debe estar en (0, 1)');
  }
  const cutoff = 0.02425;
  let x: number;
  if (value < cutoff) {
    const q = Math.sqrt(-2 * Math.log(value));
    x =
      (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
      ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  } else if (value <= 1 - cutoff) {
    const q = value - 0.5;
    const r = q * q;
    x =
      (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q /
      (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - value));
    x =
      -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
      ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  return x;
}

export const DEFAULT_CONFIDENCE = 0.95;

/**
 * Intervalo de Wilson. `total = 0` no aporta evidencia: se devuelve [0, 1] y
 * el llamador debe marcarlo como fallo (no como éxito ni como lista vacía).
 */
export function wilsonInterval(
  successes: number,
  total: number,
  confidence: number = DEFAULT_CONFIDENCE,
): WilsonInterval {
  const successesValue = requireFinite(successes, 'successes');
  const totalValue = requireFinite(total, 'total');
  const confidenceValue = requireFinite(confidence, 'confidence');
  if (!Number.isInteger(successesValue) || !Number.isInteger(totalValue) || totalValue < 0) {
    throw new EvalsError('invalid_option', 'successes y total deben ser enteros no negativos');
  }
  if (successesValue < 0 || successesValue > totalValue) {
    throw new EvalsError('invalid_option', 'successes debe estar entre 0 y total');
  }
  if (confidenceValue <= 0 || confidenceValue >= 1) {
    throw new EvalsError('invalid_option', 'confidence debe estar en (0, 1)');
  }
  const z = normalQuantile((1 + confidenceValue) / 2);
  if (totalValue === 0) {
    return {
      successes: 0,
      total: 0,
      confidence: confidenceValue,
      z,
      point: 0,
      lower: 0,
      upper: 1,
    };
  }
  const point = successesValue / totalValue;
  const z2 = z * z;
  const denominator = 1 + z2 / totalValue;
  const center = (point + z2 / (2 * totalValue)) / denominator;
  const margin =
    (z / denominator) *
    Math.sqrt((point * (1 - point)) / totalValue + z2 / (4 * totalValue * totalValue));
  return {
    successes: successesValue,
    total: totalValue,
    confidence: confidenceValue,
    z,
    point,
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
  };
}
