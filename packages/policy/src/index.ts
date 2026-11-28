// API pÃºblica de @chicken-dinner/policy: motor de reglas, presupuestos, guardia de red,
// aprobaciones humanas, redacciÃ³n de secretos, auditorÃ­a encadenada y el gobernador que
// los compone. Los fakes estÃ¡n en "@chicken-dinner/policy/testing".

export {
  ACTION_KINDS,
  EFFECTS,
  SUBJECT_KEYS,
  PolicyError,
  type Action,
  type ActionKind,
  type AttributeValue,
  type Cost,
  type Decision,
  type Effect,
  type MatchedRule,
  type Outcome,
  type PolicyErrorCode,
  type Subject,
  type SubjectKey,
} from './types.ts';

export { globMatch, compileGlob, type GlobMatcher, type GlobOptions } from './glob.ts';

export {
  evaluate,
  parseAction,
  parsePolicy,
  parsePolicyJson,
  type AttributeMatcher,
  type CompiledPolicy,
  type CompiledRule,
  type MatchDocument,
  type NumericCondition,
  type PolicyDocument,
  type RuleDocument,
} from './policy.ts';

export {
  BUDGET_SCOPES,
  BUDGET_WINDOWS,
  BudgetError,
  BudgetManager,
  addUsage,
  counterKey,
  createMemoryCounterStore,
  emptyUsage,
  parseBudgetRules,
  roundUsd,
  subUsage,
  toUsage,
  type BudgetDimension,
  type BudgetLimit,
  type BudgetManagerOptions,
  type BudgetRule,
  type BudgetScope,
  type BudgetSnapshot,
  type BudgetWindow,
  type Counter,
  type CounterStore,
  type Reservation,
  type ReserveResult,
  type TransactResult,
  type Usage,
} from './budget.ts';

export {
  classifyIp,
  createNetworkGuard,
  createNodeResolver,
  formatIp,
  ipInCidr,
  parseCidr,
  parseIPv4,
  parseIPv6,
  parseIp,
  type AddressClass,
  type Cidr,
  type IpAddress,
  type NetworkDenyCode,
  type NetworkGuard,
  type NetworkPolicy,
  type NetworkVerdict,
  type Resolver,
} from './network.ts';

export {
  ApprovalError,
  ApprovalQueue,
  awaitApproval,
  type ApprovalEvent,
  type ApprovalEventType,
  type ApprovalListener,
  type ApprovalRequest,
  type ApprovalStatus,
  type CreateApprovalInput,
} from './approval.ts';

export {
  findSecrets,
  maskFor,
  redactText,
  redactValue,
  type SecretKind,
  type SecretMatch,
} from './redact.ts';

export {
  AuditError,
  AuditLog,
  GENESIS_HASH,
  hashBody,
  stableStringify,
  verifyChain,
  verifyChainTail,
  type AuditBody,
  type AuditDraft,
  type AuditEntry,
  type AuditSink,
  type AuditStage,
  type ChainCheck,
} from './audit.ts';

export {
  createGovernor,
  type DenyStage,
  type Governor,
  type GovernorOptions,
  type Verdict,
} from './governor.ts';
export { SqliteCounterStore, SqliteAuditSink } from './sqlite.ts';
export { HotPolicy } from './hot-policy.ts';
export { requestPinned, requestPinnedRetry, requestPinnedJson, requestPinnedText, requestPinnedWithRedirects, PinnedRequestError, type PinnedJsonResponse, type PinnedRequestOptions, type PinnedRetryOptions, type PinnedResponse } from './pinned-http.ts';
export { auditByAction, auditBySubject, filterAudit, groupAudit, summarizeAudit, type AuditFilter, type AuditGroup, type AuditSummary } from './audit-report.ts';
export { budgetExposure, budgetHasExposure, budgetRuleIds, isBudgetAtLimit, isBudgetExceeded, budgetRemaining, budgetUtilization, budgetUtilizationRatio, budgetWarnings, type BudgetExposure, type BudgetUtilization } from './budget-report.ts';
export { SqlitePolicyInspector, type SqlitePolicyDiagnostics } from './sqlite.ts';
export { detectAuditSignals, type AuditSignal, type AuditSignalKind, type AuditSignalOptions } from './audit-signals.ts';
