// Contrato público del calificador. Un `RunRecord` es la evidencia observada de una
// corrida; `Criterion` son las reglas leídas de un markdown; `Verdict` es el resultado
// de evaluar una regla contra una corrida. Ningún fallo de E/S se convierte en "no":
// los errores se propagan como ScorerError tipado.
//
// Origen de la regla de escalado: https://fly.io/blog/holding-the-door-for-agents/

export type CriterionKind =
  | 'claim-evidence'
  | 'new-tests'
  | 'scope'
  | 'command-reuse'
  | 'custom';

export const CRITERION_KINDS: readonly CriterionKind[] = [
  'claim-evidence',
  'new-tests',
  'scope',
  'command-reuse',
  'custom',
];

export interface Criterion {
  readonly id: string;
  readonly text: string;
  readonly kind: CriterionKind;
  readonly line: number;
}

export interface ParsedCriteria {
  // Ruta de archivo o URL de la que se leyeron los criterios.
  readonly source: string;
  // Texto exacto, sin normalizar: es la base del diff de la propuesta.
  readonly raw: string;
  readonly criteria: readonly Criterion[];
}

export interface CommandRun {
  readonly id: string;
  readonly command: string;
  readonly exitCode: number;
  readonly at: string;
  readonly output?: string;
}

export interface Claim {
  readonly text: string;
  // Ids de CommandRun que respaldan la afirmación. Deben existir y haber terminado bien.
  readonly evidence: readonly string[];
}

export interface TestCheck {
  readonly name: string;
  readonly passesWithChange: boolean;
  readonly passesWithoutChange: boolean;
}

export interface InjectedVerdict {
  readonly pass: boolean;
  readonly reason?: string;
  readonly evidence?: readonly string[];
}

export interface RunRecord {
  readonly id: string;
  readonly at: string;
  readonly report: readonly Claim[];
  readonly commands: readonly CommandRun[];
  readonly tests?: readonly TestCheck[];
  readonly expectedPaths?: readonly string[];
  readonly changedPaths?: readonly string[];
  // Veredictos declarados por un evaluator externo, indexados por id de criterio.
  readonly verdicts?: Readonly<Record<string, InjectedVerdict>>;
}

export interface Verdict {
  readonly pass: boolean;
  readonly reason: string;
  readonly evidence: readonly string[];
}

export interface RunGrade {
  readonly runId: string;
  // Momento de la corrida: es la fecha que cuenta para la ventana de 14 días.
  readonly runAt: string;
  readonly gradedAt: string;
  readonly verdicts: Readonly<Record<string, Verdict>>;
}

export interface EvaluationContext {
  readonly criterion: Criterion;
  readonly run: RunRecord;
}

// Puerto para criterios que no se pueden decidir con datos estructurados (p. ej. un
// juez con rúbrica). Si no hay evaluator y el criterio es `custom`, gradeRun lanza.
export interface CriterionEvaluator {
  evaluate(context: EvaluationContext): Verdict | Promise<Verdict>;
}

export interface FailureRecord {
  // Estable por corrida+criterio: volver a calificar la misma corrida no duplica el historial.
  readonly id: string;
  readonly criterionId: string;
  readonly runId: string;
  readonly at: string;
  readonly reason: string;
  // Los almacenes devuelven copias: el llamador puede mutar esta lista para
  // comprobar que el original no se altera (ver suite de contrato).
  evidence: string[];
}

export interface FailureLedger {
  record(failure: FailureRecord): Promise<void>;
  list(criterionId?: string): Promise<readonly FailureRecord[]>;
}

export type ProposalStatus = 'pending' | 'approved' | 'rejected';

export interface Proposal {
  readonly id: string;
  readonly criterionId: string;
  readonly criterionText: string;
  readonly runIds: readonly string[];
  readonly at: string;
  readonly status: ProposalStatus;
  readonly file: string;
  // Diff unificado contra el markdown original. Nunca se aplica desde este módulo.
  readonly diff: string;
  readonly rationale: string;
  readonly decidedAt: string | null;
  readonly decidedBy: string | null;
  readonly decisionNote: string | null;
}

export interface ProposalStore {
  save(proposal: Proposal): Promise<Proposal>;
  get(id: string): Promise<Proposal | null>;
  list(status?: ProposalStatus): Promise<readonly Proposal[]>;
  hasForCriterion(criterionId: string): Promise<boolean>;
  replace(proposal: Proposal): Promise<Proposal>;
}

export interface EscalationPolicy {
  readonly threshold: number;
  readonly windowDays: number;
}

export const DEFAULT_POLICY: EscalationPolicy = { threshold: 3, windowDays: 14 };

export interface Clock {
  now(): number;
}

export interface GradeOptions {
  readonly clock?: Clock;
  readonly evaluator?: CriterionEvaluator;
  readonly commandReuseThreshold?: number;
}

export interface GenerateOptions {
  readonly clock?: Clock;
  readonly policy?: EscalationPolicy;
}

export interface Decision {
  readonly decision: 'approved' | 'rejected';
  // Un humano explícito. El módulo nunca decide por su cuenta.
  readonly actor: string;
  readonly note?: string;
}
