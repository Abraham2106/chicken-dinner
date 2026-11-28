// Aritmética pura de tokens y evaluación de la ventana. La regla del 40 %
// dispara una alerta al alcanzar (no superar) el umbral por defecto.

import { ContextMeterError } from './errors.ts';
import { requireAmount, requireCount, requireFraction } from './validate.ts';
import type { TokenCounts, WindowEvaluation } from './types.ts';

export function emptyTokens(): TokenCounts {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
}

export function addTokens(a: TokenCounts, b: TokenCounts): TokenCounts {
  return {
    input: requireCount(a?.input, 'a.input') + requireCount(b?.input, 'b.input'),
    output: requireCount(a?.output, 'a.output') + requireCount(b?.output, 'b.output'),
    cacheRead: requireCount(a?.cacheRead, 'a.cacheRead') + requireCount(b?.cacheRead, 'b.cacheRead'),
    cacheWrite: requireCount(a?.cacheWrite, 'a.cacheWrite') + requireCount(b?.cacheWrite, 'b.cacheWrite'),
  };
}

export function totalTokens(tokens: TokenCounts): number {
  return (
    requireCount(tokens?.input, 'tokens.input') +
    requireCount(tokens?.output, 'tokens.output') +
    requireCount(tokens?.cacheRead, 'tokens.cacheRead') +
    requireCount(tokens?.cacheWrite, 'tokens.cacheWrite')
  );
}

/** Porcentaje redondeado a dos decimales, sin locales ni separadores de miles. */
export function toPercent(ratio: number): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) {
    throw new ContextMeterError('invalid_option', 'ratio debe ser un número finito >= 0');
  }
  return Math.round(ratio * 10_000) / 100;
}

export function evaluateWindow(tokens: TokenCounts, windowTokens: number, threshold: number): WindowEvaluation {
  const size = requireAmount(windowTokens, 'windowTokens', 'invalid_option');
  if (!Number.isInteger(size) || size === 0) {
    throw new ContextMeterError('invalid_option', 'windowTokens debe ser un entero positivo');
  }
  const limit = requireFraction(threshold, 'threshold');
  const usedTokens = totalTokens(tokens);
  const ratio = usedTokens / size;
  return {
    usedTokens,
    windowTokens: size,
    ratio,
    percent: toPercent(ratio),
    threshold: limit,
    state: ratio >= limit ? 'alert' : 'ok',
  };
}
