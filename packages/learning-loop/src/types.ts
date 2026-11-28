// Contratos públicos del ciclo de aprendizaje. Todas las estructuras son de
// solo lectura: el motor crea estado nuevo en cada transición y ninguna vista
// contiene la respuesta antes de la compuerta de evocación.

/** Niveles de criticidad, de menor a mayor rigor. */
export const CRITICALITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Criticality = (typeof CRITICALITIES)[number];

export const CALIBRATIONS = ['overconfident', 'underconfident', 'calibrated', 'unmeasured'] as const;
export type Calibration = (typeof CALIBRATIONS)[number];

/** Reloj inyectable: ISO 8601 UTC, nunca `Date.now()` dentro del motor. */
export interface Clock {
  now(): string;
}
export type ClockInput = Clock | (() => string);

/**
 * Política derivada de la criticidad. Todos los umbrales son explícitos:
 * `minRetrievalsBeforeReveal` prohíbe revelar sin evocación previa;
 * `gapTolerance` fija la brecha creer/recordar admitida.
 */
export interface CriticalityPolicy {
  readonly criticality: Criticality;
  readonly minRetrievalsBeforeReveal: number;
  readonly fadeAfterStreak: number;
  readonly gapTolerance: number;
  readonly beliefThreshold: number;
  readonly masteryAttempts: number;
  readonly masteryStreak: number;
  readonly masteryRate: number;
  readonly requireCalibration: boolean;
  readonly successIntervalMs: number;
  readonly retryIntervalMs: number;
}

export interface CardInput {
  readonly id: string;
  readonly prompt: string;
  readonly answer: string;
  /** Escalera de pistas: de la más general (índice 0) a la más específica. */
  readonly hints?: readonly string[];
  /** Respuestas alternativas aceptadas por el evaluador exacto. */
  readonly accepted?: readonly string[];
}

export interface Card extends CardInput {
  readonly hints: readonly string[];
  readonly accepted: readonly string[];
}

export interface CardView {
  readonly id: string;
  readonly prompt: string;
  readonly hintCount: number;
}

/** Entrada del puerto de evaluación: contiene la esperada, nunca se expone al alumno. */
export interface RecallEvaluatorInput {
  readonly cardId: string;
  readonly prompt: string;
  readonly expected: string;
  readonly accepted: readonly string[];
  readonly recalled: string;
}

export interface RecallEvaluatorResult {
  readonly correct: boolean;
}

export interface RecallEvaluator {
  evaluate(input: RecallEvaluatorInput): RecallEvaluatorResult | Promise<RecallEvaluatorResult>;
}

export interface AttemptInput {
  readonly cardId: string;
  /** Recuerdo del alumno antes de ver la respuesta; no puede estar vacío. */
  readonly recalled: string;
  /** Creencia previa de saberlo, en [0, 1]. Se pide ANTES de corregir. */
  readonly confidence: number;
  /** El propio alumno declara si usó una pista. */
  readonly usedHint: boolean;
}

export interface AttemptRecord {
  readonly seq: number;
  readonly cardId: string;
  readonly confidence: number;
  readonly correct: boolean;
  readonly usedHint: boolean;
  readonly hintLevel: number;
  readonly at: string;
  readonly believedKnown: boolean;
}

export interface GapSample {
  readonly seq: number;
  readonly confidence: number;
  readonly correct: boolean;
  readonly signedGap: number;
}

/**
 * Brecha explícita entre "creer que se sabe" y "realmente recordar".
 * `signedGap = creenciaMedia - tasaDeRecuerdo`: positivo es sobreconfianza.
 */
export interface GapReport {
  readonly cardId: string;
  readonly criticality: Criticality;
  readonly attempts: number;
  readonly beliefMean: number;
  readonly recallRate: number;
  readonly signedGap: number;
  readonly absoluteGap: number;
  readonly calibration: Calibration;
  readonly tolerance: number;
  readonly withinTolerance: boolean;
  readonly believedKnown: number;
  readonly believedKnownButFailed: number;
  readonly recalledButDoubted: number;
  readonly samples: readonly GapSample[];
}

export interface AttemptResult {
  readonly cardId: string;
  readonly seq: number;
  readonly correct: boolean;
  readonly confidence: number;
  readonly usedHint: boolean;
  readonly hintLevel: number;
  readonly streak: number;
  readonly fades: number;
  readonly restores: number;
  readonly canReveal: boolean;
  readonly dueAt: string;
  readonly mastered: boolean;
  readonly at: string;
  readonly gap: GapReport;
}

/** Vista de evocación: nunca contiene `answer` ni `accepted`. */
export interface RecallPrompt {
  readonly cardId: string;
  readonly prompt: string;
  readonly hints: readonly string[];
  readonly hintLevel: number;
  readonly attempts: number;
  readonly retrievalsBeforeReveal: number;
  readonly canReveal: boolean;
  readonly dueAt: string;
  readonly mastered: boolean;
}

export interface RevealResult {
  readonly cardId: string;
  readonly answer: string;
  readonly accepted: readonly string[];
  readonly attemptsUsed: number;
  readonly revealedAt: string;
  readonly gap: GapReport;
}

/** Estado inmutable de una tarjeta; `policy` viaja con él para que el motor sea puro. */
export interface CardState {
  readonly card: Card;
  readonly policy: CriticalityPolicy;
  readonly attempts: readonly AttemptRecord[];
  readonly hintLevel: number;
  readonly streak: number;
  readonly fades: number;
  readonly restores: number;
  readonly attemptsSinceReveal: number;
  readonly revealedAt: string | null;
  readonly dueAt: string;
  readonly mastered: boolean;
}

export interface CardProgress {
  readonly cardId: string;
  readonly prompt: string;
  readonly hintLevel: number;
  readonly attempts: number;
  readonly attemptsSinceReveal: number;
  readonly dueAt: string;
  readonly mastered: boolean;
  readonly gap: GapReport;
}

export interface SessionSnapshot {
  readonly id: string;
  readonly criticality: Criticality;
  readonly policy: CriticalityPolicy;
  readonly cards: readonly CardProgress[];
}

/** Puerto de almacenamiento del estado; el adapter de referencia es en memoria. */
export interface SessionStateStore {
  get(cardId: string): CardState | undefined;
  put(cardId: string, state: CardState): void;
  list(): readonly CardState[];
}

/** Puerto de sesión: evocación → evaluación → revelado → informe de brecha. */
export interface LearningSession {
  readonly id: string;
  readonly criticality: Criticality;
  readonly policy: CriticalityPolicy;
  addCard(input: CardInput): Promise<CardView>;
  ask(cardId: string): Promise<RecallPrompt>;
  submit(input: AttemptInput): Promise<AttemptResult>;
  reveal(cardId: string): Promise<RevealResult>;
  report(cardId: string): Promise<GapReport>;
  list(): Promise<readonly CardProgress[]>;
  snapshot(): Promise<SessionSnapshot>;
}
