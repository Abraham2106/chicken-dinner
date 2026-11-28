// Contratos públicos del módulo de evaluación: jueces, checks deterministas,
// suites selladas, veredictos y puertos. Todos los tipos son de solo lectura.

export const FAILURE_LABELS = [
  'deterministic_failure',
  'missing_required_text',
  'forbidden_text',
  'regex_mismatch',
  'length_exceeded',
  'judge_below_threshold',
  'rubric_mismatch',
  'all_skipped',
  'partial_skip',
  'case_failed',
  'case_error',
  'invalid_verdict',
  'negative_control_leak',
  'seal_broken',
  'wilson_below_threshold',
  'no_verdicts',
] as const;

export type FailureLabel = (typeof FAILURE_LABELS)[number];

export const VERDICTS = ['pass', 'fail', 'skipped'] as const;
export type Verdict = (typeof VERDICTS)[number];

export type VerdictSource = 'code' | 'judge' | 'none';

// ---------------------------------------------------------------------------
// Rúbrica fija e inmutable
// ---------------------------------------------------------------------------

export interface RubricLevel {
  readonly score: number;
  readonly label: string;
  readonly description: string;
}

export interface RubricCriterion {
  readonly id: string;
  readonly weight: number;
  readonly description: string;
  readonly levels: readonly RubricLevel[];
}

export interface RubricSpec {
  readonly id: string;
  readonly version: number;
  readonly criteria: readonly RubricCriterion[];
  /** Puntuación ponderada mínima para aprobar. */
  readonly passScore: number;
}

export interface Rubric extends RubricSpec {
  /** Huella sha256 de la definición; el juez debe devolverla sin cambios. */
  readonly digest: string;
}

export interface CriterionScore {
  readonly criterionId: string;
  /** Debe ser exactamente uno de los `score` de los niveles del criterio. */
  readonly level: number;
}

export interface JudgeResult {
  readonly rubricDigest: string;
  readonly scores: readonly CriterionScore[];
  readonly rationale?: string;
}

export interface JudgeInput {
  readonly caseId: string;
  readonly prompt: string;
  readonly output: string;
  readonly rubric: Rubric;
  readonly rubricDigest: string;
}

/** Puerto del juez. No recibe respuestas esperadas ni etiquetas del suite sellado. */
export interface JudgePort {
  judge(input: JudgeInput): Promise<JudgeResult> | JudgeResult;
}

export interface JudgeVerdict {
  readonly outcome: 'pass' | 'fail';
  readonly score: number;
  readonly labels: readonly FailureLabel[];
  readonly detail: string;
}

// ---------------------------------------------------------------------------
// Fase determinista
// ---------------------------------------------------------------------------

export interface CheckInput {
  readonly caseId: string;
  readonly prompt: string;
  readonly output: string;
}

export type CheckResult =
  | { readonly status: 'pass'; readonly detail?: string }
  | { readonly status: 'fail'; readonly reason: string }
  | { readonly status: 'not_applicable' };

export interface DeterministicCheck {
  readonly id: string;
  readonly label?: FailureLabel;
  evaluate(input: CheckInput): CheckResult | Promise<CheckResult>;
}

export interface FailedCheck {
  readonly checkId: string;
  readonly reason: string;
  readonly label: FailureLabel;
}

export interface DeterministicVerdict {
  readonly outcome: 'fail' | 'pass' | 'not_applicable';
  readonly failed: readonly FailedCheck[];
  readonly passed: readonly string[];
}

export interface PrecedenceVerdict {
  readonly outcome: 'pass' | 'fail';
  readonly source: VerdictSource;
  readonly labels: readonly FailureLabel[];
  readonly score: number | null;
  readonly detail: string;
}

// ---------------------------------------------------------------------------
// Suite sellada y modelo
// ---------------------------------------------------------------------------

export interface EvalCase {
  readonly id: string;
  readonly prompt: string;
  /** Respuesta esperada: sellada, nunca se entrega al modelo ni al juez. */
  readonly expected?: string;
  /** Control negativo: el pipeline debe rechazarlo (veredicto fail). */
  readonly negative?: boolean;
  readonly tags?: readonly string[];
}

export interface SuiteSpec {
  readonly id: string;
  readonly version: number;
  readonly cases: readonly EvalCase[];
}

export interface SealedSuite extends SuiteSpec {
  readonly digest: string;
}

/** Vista pública de un caso: sin `expected`, sin `negative` y sin `tags`. */
export interface SealedCaseView {
  readonly id: string;
  readonly prompt: string;
}

export interface ModelAttempt {
  readonly caseId: string;
  readonly output: string | null;
  readonly skipped?: boolean;
}

export interface ModelRequest {
  readonly caseId: string;
  readonly prompt: string;
}

/** Puerto del modelo. Solo ve el prompt, nunca el caso sellado. */
export interface ModelRunner {
  run(input: ModelRequest): Promise<ModelAttempt> | ModelAttempt;
}

export interface EvalDeps {
  readonly rubric: Rubric;
  readonly judge: JudgePort;
  readonly model: ModelRunner;
  readonly checks?: readonly DeterministicCheck[];
}

export interface CaseVerdict {
  readonly caseId: string;
  readonly verdict: Verdict;
  readonly source: VerdictSource;
  readonly labels: readonly FailureLabel[];
  readonly score: number | null;
  readonly detail: string;
}

export interface CaseError {
  readonly caseId: string;
  readonly code: string;
  readonly message: string;
}

export interface WilsonInterval {
  readonly successes: number;
  readonly total: number;
  readonly confidence: number;
  readonly z: number;
  readonly point: number;
  readonly lower: number;
  readonly upper: number;
}

export interface SuiteOptions {
  readonly confidence?: number;
  readonly minLowerBound?: number;
}

export interface SuiteReport {
  readonly suiteId: string;
  readonly digest: string;
  readonly sealOk: boolean;
  readonly verdict: 'pass' | 'fail';
  readonly labels: readonly FailureLabel[];
  readonly counts: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly errored: number;
  };
  readonly verdicts: readonly CaseVerdict[];
  readonly errors: readonly CaseError[];
  readonly wilson: WilsonInterval;
  readonly negativeControls: {
    readonly total: number;
    readonly rejected: number;
    readonly leaked: readonly string[];
  };
  readonly allSkipped: boolean;
  readonly thresholds: {
    readonly confidence: number;
    readonly minLowerBound: number;
  };
}
