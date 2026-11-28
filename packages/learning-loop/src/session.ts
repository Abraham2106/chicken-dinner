// Adapter de referencia: sesión en memoria sobre el motor puro. El estado se
// guarda en un puerto `SessionStateStore`, así que un adapter durable puede
// sustituirlo sin cambiar `LearningSession`.

import { cardView, createCard } from './card.ts';
import { asClock, applyAttempt, buildPrompt, buildReveal, canReveal, cardProgress, computeGap, createInitialState, describeAttempt } from './engine.ts';
import { createExactEvaluator } from './evaluator.ts';
import { LearningLoopError, asLearningLoopError } from './errors.ts';
import { resolvePolicy } from './policy.ts';
import { assertBoolean, assertFiniteNumber, assertIso, assertNonEmpty } from './validate.ts';
import type {
  AttemptInput,
  CardInput,
  CardState,
  ClockInput,
  Criticality,
  CriticalityPolicy,
  LearningSession,
  RecallEvaluator,
  RecallEvaluatorResult,
  SessionStateStore,
} from './types.ts';

export interface MemoryLearningSessionOptions {
  readonly id?: string;
  readonly criticality?: Criticality;
  readonly policy?: Partial<CriticalityPolicy>;
  readonly clock?: ClockInput;
  readonly evaluator?: RecallEvaluator;
  readonly store?: SessionStateStore;
}

export function createMemoryStateStore(initial: readonly CardState[] = []): SessionStateStore {
  const entries = new Map<string, CardState>();
  for (const state of initial) entries.set(state.card.id, state);
  return {
    get(cardId: string): CardState | undefined {
      return entries.get(cardId);
    },
    put(cardId: string, state: CardState): void {
      if (cardId !== state.card.id) {
        throw new LearningLoopError('invalid_option', 'la clave no coincide con la tarjeta');
      }
      entries.set(cardId, state);
    },
    list(): readonly CardState[] {
      return Object.freeze([...entries.values()]);
    },
  };
}

function isEvaluationResult(value: unknown): value is RecallEvaluatorResult {
  return typeof value === 'object' && value !== null
    && typeof (value as RecallEvaluatorResult).correct === 'boolean';
}

function currentIso(clock: { now(): string }): string {
  return assertIso(clock.now(), 'clock.now()');
}

export function createMemoryLearningSession(options: MemoryLearningSessionOptions = {}): LearningSession {
  const id = assertNonEmpty(options.id ?? 'session-1', 'id');
  const criticality = options.criticality ?? 'medium';
  const policy = resolvePolicy(criticality, options.policy);
  const clock = asClock(options.clock);
  const evaluator = options.evaluator ?? createExactEvaluator();
  const store = options.store ?? createMemoryStateStore();

  function requireState(cardId: string): CardState {
    const key = assertNonEmpty(cardId, 'cardId', 'invalid_card');
    try {
      const state = store.get(key);
      if (state === undefined) throw new LearningLoopError('card_not_found', 'tarjeta desconocida');
      return state;
    } catch (error) {
      throw asLearningLoopError(error, 'storage_failed', 'fallo al leer el estado de la sesión');
    }
  }

  function putState(cardId: string, state: CardState): void {
    try {
      store.put(cardId, state);
    } catch (error) {
      throw asLearningLoopError(error, 'storage_failed', 'fallo al guardar el estado de la sesión');
    }
  }

  function listStates(): readonly CardState[] {
    try {
      return store.list();
    } catch (error) {
      throw asLearningLoopError(error, 'storage_failed', 'fallo al listar el estado de la sesión');
    }
  }

  return {
    id,
    criticality,
    policy,
    async addCard(input: CardInput) {
      const card = createCard(input);
      let existing: CardState | undefined;
      try {
        existing = store.get(card.id);
      } catch (error) {
        throw asLearningLoopError(error, 'storage_failed', 'fallo al leer el estado de la sesión');
      }
      if (existing !== undefined) {
        throw new LearningLoopError('duplicate_card', 'la tarjeta ya existe en la sesión');
      }
      putState(card.id, createInitialState(card, policy, currentIso(clock)));
      return cardView(card);
    },
    async ask(cardId: string) {
      return buildPrompt(requireState(cardId));
    },
    async submit(input: AttemptInput) {
      const cardId = assertNonEmpty(input?.cardId, 'cardId', 'invalid_attempt');
      const recalled = assertNonEmpty(input?.recalled, 'recalled', 'invalid_attempt');
      const confidence = assertFiniteNumber(input?.confidence, 'confidence', 0, 1, 'invalid_attempt');
      const usedHint = assertBoolean(input?.usedHint, 'usedHint', 'invalid_attempt');
      const state = requireState(cardId);
      const attempt: AttemptInput = { cardId, recalled, confidence, usedHint };

      let raw: unknown;
      try {
        raw = await evaluator.evaluate({
          cardId,
          prompt: state.card.prompt,
          expected: state.card.answer,
          accepted: state.card.accepted,
          recalled,
        });
      } catch (error) {
        throw asLearningLoopError(error, 'evaluation_failed', 'fallo al evaluar el recuerdo');
      }
      if (!isEvaluationResult(raw)) {
        throw new LearningLoopError('invalid_evaluator_result', 'el evaluador debe devolver correct: boolean');
      }

      const next = applyAttempt(state, attempt, raw.correct, currentIso(clock));
      putState(cardId, next);
      return describeAttempt(next);
    },
    async reveal(cardId: string) {
      const state = requireState(cardId);
      if (!canReveal(state)) {
        throw new LearningLoopError('recall_required', 'debe evocar antes de revelar la respuesta');
      }
      const now = currentIso(clock);
      const result = buildReveal(state, now);
      putState(cardId, Object.freeze({
        ...state,
        attemptsSinceReveal: 0,
        revealedAt: now,
      }));
      return result;
    },
    async report(cardId: string) {
      return computeGap(requireState(cardId));
    },
    async list() {
      return Object.freeze(listStates().map(cardProgress));
    },
    async snapshot() {
      const cards = Object.freeze(listStates().map(cardProgress));
      return Object.freeze({ id, criticality, policy, cards });
    },
  };
}
