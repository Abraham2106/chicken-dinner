// Fakes fieles para pruebas: reloj manual, evaluador exacto con ramas
// controladas y una sesión que usa el MISMO motor y el MISMO puerto que el
// adapter de producción. No son stubs: cualquier contrato que pase aquí
// ejercita la lógica real.

import { createExactEvaluator } from './evaluator.ts';
import { LearningLoopError } from './errors.ts';
import { createMemoryLearningSession, createMemoryStateStore } from './session.ts';
import { assertIso } from './validate.ts';
import type {
  Clock,
  LearningSession,
  RecallEvaluator,
  RecallEvaluatorInput,
  SessionStateStore,
} from './types.ts';

export interface ManualClock extends Clock {
  (): string;
  advance(ms: number): void;
  set(iso: string): void;
}

export function createManualClock(startIso = '2026-11-27T00:00:00.000Z'): ManualClock {
  let current = Date.parse(assertIso(startIso, 'startIso'));
  const now = (): string => new Date(current).toISOString();
  const clock = now as ManualClock;
  clock.now = now;
  clock.advance = (ms: number): void => {
    if (!Number.isFinite(ms)) throw new LearningLoopError('invalid_clock', 'el avance debe ser finito');
    const next = current + ms;
    if (!Number.isFinite(new Date(next).getTime())) {
      throw new LearningLoopError('invalid_clock', 'el avance sale del rango de fechas');
    }
    current = next;
  };
  clock.set = (iso: string): void => {
    current = Date.parse(assertIso(iso, 'iso'));
  };
  return clock;
}

export interface FakeEvaluatorOptions {
  /** Fuerza el veredicto por id de tarjeta; si no está, se usa el evaluador exacto. */
  readonly correctFor?: Readonly<Record<string, boolean>>;
  /** Simula un fallo del puerto por id de tarjeta. */
  readonly failFor?: readonly string[];
}

export interface FakeEvaluator extends RecallEvaluator {
  readonly calls: readonly RecallEvaluatorInput[];
}

export function createFakeEvaluator(options: FakeEvaluatorOptions = {}): FakeEvaluator {
  const exact = createExactEvaluator();
  const calls: RecallEvaluatorInput[] = [];
  return {
    calls,
    evaluate(input: RecallEvaluatorInput) {
      calls.push(Object.freeze({ ...input }));
      if (options.failFor?.includes(input.cardId) === true) {
        throw new LearningLoopError('evaluation_failed', 'fallo simulado del evaluador');
      }
      const forced = options.correctFor?.[input.cardId];
      if (typeof forced === 'boolean') return Object.freeze({ correct: forced });
      return exact.evaluate(input);
    },
  };
}

export interface FakeLearningSessionOptions {
  readonly id?: string;
  readonly startIso?: string;
  readonly evaluatorOptions?: FakeEvaluatorOptions;
}

export interface FakeLearningSession {
  readonly session: LearningSession;
  readonly clock: ManualClock;
  readonly evaluator: FakeEvaluator;
  readonly store: SessionStateStore;
}

export function createFakeLearningSession(options: FakeLearningSessionOptions = {}): FakeLearningSession {
  const clock = createManualClock(options.startIso);
  const evaluator = createFakeEvaluator(options.evaluatorOptions);
  const store = createMemoryStateStore();
  const session = createMemoryLearningSession({
    id: options.id,
    criticality: 'low',
    clock,
    evaluator,
    store,
  });
  return { session, clock, evaluator, store };
}

export { createMemoryStateStore } from './session.ts';
