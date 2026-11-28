// API pública de @chicken-dinner/scorer. Los almacenes en memoria, el reloj manual
// y el transporte falso están en "@chicken-dinner/scorer/testing".

export {
  SCORER_ERROR_CODES,
  ScorerError,
  isScorerError,
  type ScorerErrorCode,
  type ScorerErrorOptions,
} from './errors.ts';

export {
  CRITERION_KINDS,
  DEFAULT_POLICY,
  type Criterion,
  type CriterionEvaluator,
  type CriterionKind,
  type Decision,
  type EscalationPolicy,
  type EvaluationContext,
  type FailureLedger,
  type FailureRecord,
  type ParsedCriteria,
  type Proposal,
  type ProposalStatus,
  type ProposalStore,
  type RunGrade,
  type RunRecord,
  type Clock,
  type Claim,
  type CommandRun,
  type GradeOptions,
  type GenerateOptions,
  type InjectedVerdict,
  type TestCheck,
  type Verdict,
} from './types.ts';

export { idFromText, parseCriteria, readCriteria } from './criteria.ts';
export { evaluateCriterion, gradeRun } from './grading.ts';
export { diffLines, splitLines, unifiedDiff, type DiffLine, type UnifiedDiffOptions } from './diff.ts';
export { failureId, failuresInWindow, distinctRuns, recordGrade } from './ledger.ts';
export { findEscalations, generateProposals, decideProposal, type Escalation } from './proposals.ts';
export {
  fetchTransport,
  readRemoteCriteria,
  resolveEndpoint,
  SPRITES_GATEWAY_BASE,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RemoteAuth,
  type RemoteCriteriaSource,
  type RemoteEndpoint,
} from './transport.ts';
