// Circuit breaker fail-open: tras N fallos consecutivos deja de llamar al
// proveedor y devuelve respuestas "skipped" con la política elegida.

import { DecisionError, isDecisionError } from './errors.ts';
import type { AnswerMap, Decider, DecisionRequest, FailPolicy, QuestionMap } from './types.ts';

export interface BreakerState {
  readonly failures: number;
  readonly open: boolean;
  readonly trips: number;
}

export interface BreakerOptions {
  readonly threshold?: number;
  readonly policy?: FailPolicy;
  readonly onStateChange?: (state: BreakerState) => void;
}

export interface CircuitDecider extends Decider {
  readonly state: BreakerState;
  reset(): void;
}

function skippedAnswers<Q extends QuestionMap>(questions: Q, policy: FailPolicy): AnswerMap<Q> {
  return Object.fromEntries(
    Object.keys(questions).map((question) => [
      question,
      { status: 'skipped', question, reason: 'circuit-open', policy },
    ]),
  ) as AnswerMap<Q>;
}

export function circuitBreaker(decider: Decider, options: BreakerOptions = {}): CircuitDecider {
  const threshold = options.threshold ?? 5;
  const policy = options.policy ?? 'fail-open';
  if (!Number.isInteger(threshold) || threshold < 1) {
    throw new DecisionError('invalid_option', 'threshold debe ser un entero positivo');
  }
  let failures = 0;
  let open = false;
  let trips = 0;

  const snapshot = (): BreakerState => ({ failures, open, trips });

  return {
    async evaluate<Q extends QuestionMap>(request: DecisionRequest<Q>): Promise<AnswerMap<Q>> {
      if (open) return skippedAnswers(request.questions, policy);
      try {
        const result = await decider.evaluate(request);
        failures = 0;
        return result;
      } catch (error) {
        if (!isDecisionError(error)) throw error;
        failures += 1;
        if (failures >= threshold && !open) {
          open = true;
          trips += 1;
          options.onStateChange?.(snapshot());
        }
        throw error;
      }
    },
    get state(): BreakerState {
      return snapshot();
    },
    reset(): void {
      failures = 0;
      open = false;
    },
  };
}
