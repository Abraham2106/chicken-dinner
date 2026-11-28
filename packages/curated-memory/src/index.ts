// API pública del paquete: un único punto de entrada para el servicio, los
// tipos del dominio, las puertas, el almacenamiento y el transporte.

export { CURATED_MEMORY_ERROR_CODES, CuratedMemoryError, isCuratedMemoryError } from './errors.ts';
export type { CuratedMemoryErrorCode, CuratedMemoryErrorOptions } from './errors.ts';

export { RECORD_KINDS, RECORD_STATUSES, SHA1_PATTERN, EMPTY_STATE } from './types.ts';
export type {
  RecordKind,
  RecordStatus,
  SourceRef,
  ReviewDetail,
  ReviewMarker,
  MemoryRecord,
  DailyLogEntry,
  StoredState,
  EntryInput,
  ExitInput,
  GateResult,
  EntryGate,
  ExitGate,
  MemoryStorage,
} from './types.ts';

export {
  assertValidSha1,
  assertValidSource,
  assertValidSources,
  assertValidStatement,
  assertValidEntryInput,
  assertValidState,
  cloneState,
  findRecord,
} from './schema.ts';

export {
  requireEvidenceEntryGate,
  requireCitationExitGate,
  DEFAULT_ENTRY_GATE,
  DEFAULT_EXIT_GATE,
} from './gates.ts';
export type { EvidencePolicy, ExitPolicy } from './gates.ts';

export { analyzeLineage, applyLineage, clearReview } from './lineage.ts';
export type { ObservedSource, LineageChange, LineageReport } from './lineage.ts';

export { renderMarkdown, dailyLogWeight } from './markdown.ts';
export type { MarkdownOptions } from './markdown.ts';

export { createMemoryStorage, createAtomicFileStorage } from './storage.ts';
export type { AtomicFileStorageOptions } from './storage.ts';

export { SPRITES_GATEWAY_BASE, fetchTransport, gatewayUrl, buildSourceRequest, assertHttpSuccess, header } from './transport.ts';
export type { HttpRequest, HttpResponse, HttpTransport, SourceAuth } from './transport.ts';

export { sha1Hex, fetchSource } from './source.ts';
export type { FetchedSource } from './source.ts';

export { createCuratedMemory } from './core.ts';
export type { CuratedMemoryOptions, ProposeInput, ListOptions, RecallOptions, CuratedMemory } from './core.ts';
