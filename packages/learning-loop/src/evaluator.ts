// Evaluador exacto determinista: sin juez, sin red y sin heurísticas opacas.
// La normalización es independiente de la configuración regional del equipo.

import type { RecallEvaluator, RecallEvaluatorInput, RecallEvaluatorResult } from './types.ts';

export function normalizeAnswer(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:!?¡¿]+$/g, '');
}

export function createExactEvaluator(): RecallEvaluator {
  return {
    evaluate(input: RecallEvaluatorInput): RecallEvaluatorResult {
      const recalled = normalizeAnswer(input.recalled);
      if (recalled.length === 0) return Object.freeze({ correct: false });
      const expected = normalizeAnswer(input.expected);
      if (recalled === expected) return Object.freeze({ correct: true });
      const matched = input.accepted.some((value) => normalizeAnswer(value) === recalled);
      return Object.freeze({ correct: matched });
    },
  };
}
