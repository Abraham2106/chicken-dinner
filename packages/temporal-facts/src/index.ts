// API pública de @chicken-dinner/temporal-facts.

export { TEMPORAL_FACTS_ERROR_CODES, TemporalFactsError, isTemporalFactsError } from './errors.ts';
export type { TemporalFactsErrorCode, TemporalFactsErrorOptions } from './errors.ts';

export { FACT_STATUSES, EMPTY_STATE } from './types.ts';
export type {
  FactStatus,
  SourceCitation,
  Fact,
  StoredState,
  AssertFactInput,
  AsOfQuery,
  DiffOptions,
  FactChange,
  FactDiff,
  ListOptions,
  Clock,
  ClockInput,
  FactStorage,
  FactStore,
  FactStoreOptions,
} from './types.ts';

export {
  assertIso,
  optionalIso,
  assertNonEmptyString,
  optionalString,
  assertConfidence,
  assertStringArray,
  assertSourceCitation,
  assertSources,
  assertFactStatus,
  assertValidFact,
  assertValidState,
  cloneFact,
  cloneState,
} from './validate.ts';

export { DAY_MS, shiftIso, weekBefore, monthBefore, asClock, compareIso } from './time.ts';
export { changedFields, contentChanges, buildDiff } from './diff.ts';
export { createMemoryStorage, createAtomicFileStorage } from './storage.ts';
export type { AtomicFileStorageOptions } from './storage.ts';
export { createFactStore } from './store.ts';
