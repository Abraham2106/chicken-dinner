// Lectura estricta de juicios: NaN, infinito, respuestas ausentes o tipos
// inesperados se tratan como "no sé", nunca como cero ni como "no".

import { DecisionError } from './errors.ts';
import { isAnswered, isVerdictLabel, VERDICT_LABELS } from './types.ts';
import type { Answer, ChoiceAnswer, JudgmentResult, Verdict, VerdictLabel } from './types.ts';

function unit(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new DecisionError('invalid_answer', `${name} debe ser un número finito en [0, 1]`);
  }
  return value;
}

export function choiceProbability<K extends string>(answer: ChoiceAnswer<K>): number {
  const chosen = answer.probabilities[answer.choice];
  if (chosen !== undefined) return unit(chosen, `probabilidad de ${answer.choice}`);
  return unit(answer.confidence, 'confidence');
}

export function probabilityOf(answer: Answer): number {
  switch (answer.kind) {
    case 'noul':
      return unit(answer.probability, 'noul');
    case 'choice':
      return choiceProbability(answer);
    case 'score': {
      const score = answer.score;
      if (!Number.isFinite(score)) throw new DecisionError('invalid_answer', 'score debe ser finito');
      return score;
    }
  }
}

export function describeAnswer(answer: Answer): string {
  switch (answer.kind) {
    case 'noul':
      return 'noul';
    case 'choice':
      return `choice=${answer.choice}`;
    case 'score':
      return `score=${answer.score}`;
  }
}

export function verdictFromAnswer(answer: ChoiceAnswer<string>): Verdict {
  if (!isVerdictLabel(answer.choice)) {
    throw new DecisionError('invalid_answer', `etiqueta de veredicto desconocida: ${answer.choice}`);
  }
  const probabilities = {} as Record<VerdictLabel, number>;
  for (const label of VERDICT_LABELS) {
    const value = answer.probabilities[label];
    if (value === undefined) {
      throw new DecisionError('invalid_answer', `falta la probabilidad de ${label}`);
    }
    probabilities[label] = unit(value, `probabilidad de ${label}`);
  }
  return { choice: answer.choice, confidence: unit(answer.confidence, 'confidence'), probabilities };
}

export function answeredProbability(result: JudgmentResult<Answer>): number {
  if (!isAnswered(result)) {
    throw new DecisionError('invalid_answer', `sin respuesta para ${result.question}`);
  }
  return probabilityOf(result.answer);
}
