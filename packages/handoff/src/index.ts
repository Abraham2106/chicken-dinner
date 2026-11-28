// API pública de @chicken-dinner/handoff. Los fakes y el reloj manual están en
// "@chicken-dinner/handoff/testing".

export {
  HANDOFF_ERROR_CODES,
  HandoffError,
  isHandoffError,
  type HandoffErrorCode,
  type HandoffErrorOptions,
} from './errors.ts';

export {
  ID_PATTERN,
  ISO_TIMESTAMP_PATTERN,
  LIMITS,
  PRIORITIES,
  SCHEMA_VERSION,
  SEVERITIES,
  type BriefOptions,
  type BriefResult,
  type CheckItem,
  type Checklist,
  type Decision,
  type Evidence,
  type Handoff,
  type HandoffDiff,
  type HandoffDraft,
  type HandoffIssue,
  type Identity,
  type LineChange,
  type LogEntry,
  type PendingItem,
  type Priority,
  type Risk,
  type SectionDelta,
  type Severity,
  type Status,
  type ValidationResult,
} from './types.ts';

export { assertHandoff, validateHandoff } from './schema.ts';
export { canonicalJson, checksumHandoff, parseHandoff, serializeHandoff } from './codec.ts';
export {
  REDACTION_MARK,
  briefSafe,
  coreBriefLines,
  estimateTokens,
  handoffStrings,
  normalizeInline,
  redactSecrets,
  toBrief,
} from './brief.ts';
export {
  checkCompleteness,
  makeChecklist,
  verifyBrief,
  type VerifyBriefOptions,
} from './verify.ts';
export { diffHandoffs, diffLines, formatDiff } from './diff.ts';
export {
  createHandoff,
  nextHandoff,
  nodeFsStore,
  readChain,
  type CreateHandoffOptions,
  type HandoffStore,
  type NodeFsStoreOptions,
} from './store.ts';
export {
  SPRITES_GATEWAY_BASE,
  createRemoteHandoffStore,
  fetchTransport,
  resolveEndpoint,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RemoteAuth,
  type RemoteEndpoint,
  type RemoteHandoffStoreOptions,
} from './transport.ts';
