// Fábrica del servicio de memoria curada. Aquí vive la semántica: el log es un
// stream append-only y la memoria curada solo se crea mediante promoción explícita.

import { randomUUID } from 'node:crypto';
import { CuratedMemoryError } from './errors.ts';
import { DEFAULT_ENTRY_GATE, DEFAULT_EXIT_GATE } from './gates.ts';
import { analyzeLineage, applyLineage, clearReview as clearReviewInState } from './lineage.ts';
import type { LineageReport, ObservedSource } from './lineage.ts';
import { renderMarkdown as renderMarkdownFromState } from './markdown.ts';
import type { MarkdownOptions } from './markdown.ts';
import {
  assertValidEntryInput,
  assertValidSources,
  assertValidState,
  assertValidStatement,
  cloneState,
  findRecord,
} from './schema.ts';
import { EMPTY_STATE } from './types.ts';
import type {
  DailyLogEntry,
  EntryInput,
  EntryGate,
  ExitGate,
  MemoryRecord,
  MemoryStorage,
  RecordKind,
  RecordStatus,
  SourceRef,
  StoredState,
} from './types.ts';

export interface CuratedMemoryOptions {
  readonly storage: MemoryStorage;
  readonly now?: () => string;
  readonly idGenerator?: () => string;
  readonly entryGate?: EntryGate;
  readonly exitGate?: ExitGate;
}

export interface ProposeInput {
  readonly kind: RecordKind;
  readonly statement: string;
  readonly sources: readonly SourceRef[];
  readonly approvedBy: string;
}

export interface ListOptions {
  readonly status?: RecordStatus;
  readonly kind?: RecordKind;
  readonly includeReviewed?: boolean;
}

export interface RecallOptions {
  readonly limit?: number;
  readonly halfLifeDays?: number;
  readonly includeDailyLog?: boolean;
}

export interface CuratedMemory {
  readonly storage: MemoryStorage;
  appendDailyLog(input: { readonly text: string; readonly sources?: readonly SourceRef[] }): Promise<DailyLogEntry>;
  dailyLog(): Promise<readonly DailyLogEntry[]>;
  promote(input: ProposeInput): Promise<MemoryRecord>;
  replace(id: string, input: ProposeInput): Promise<{ readonly previous: MemoryRecord; readonly record: MemoryRecord }>;
  deprecate(id: string, reason: string): Promise<MemoryRecord>;
  recordUse(id: string, outcome: 'acierto' | 'fallo'): Promise<MemoryRecord>;
  clearReview(id: string): Promise<MemoryRecord>;
  list(options?: ListOptions): Promise<readonly MemoryRecord[]>;
  get(id: string): Promise<MemoryRecord | null>;
  recall(query: string, options?: RecallOptions): Promise<readonly MemoryRecord[]>;
  checkLineage(observed: readonly ObservedSource[]): Promise<LineageReport>;
  markForReview(report: LineageReport): Promise<readonly string[]>;
  renderMarkdown(options?: MarkdownOptions): Promise<string>;
  state(): Promise<StoredState>;
}

interface RecallScore {
  readonly tokens: number;
  readonly reliability: number;
  readonly date: number;
}

function tokenize(query: string): readonly string[] {
  const matches = query.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return matches === null ? [] : [...new Set(matches)];
}

function scoreRecord(record: MemoryRecord, tokens: readonly string[]): RecallScore {
  const statement = record.statement.toLowerCase();
  let matches = 0;
  for (const token of tokens) {
    if (statement.includes(token)) {
      matches += 1;
    }
  }
  return {
    tokens: matches,
    reliability: record.uses === 0 ? 0 : record.hits / record.uses,
    date: Date.parse(record.date),
  };
}

function compareScores(a: RecallScore, b: RecallScore): number {
  if (a.tokens !== b.tokens) {
    return a.tokens - b.tokens;
  }
  if (a.reliability !== b.reliability) {
    return a.reliability - b.reliability;
  }
  return a.date - b.date;
}

export function createCuratedMemory(options: CuratedMemoryOptions): CuratedMemory {
  const storage = options.storage;
  const now = options.now ?? (() => new Date().toISOString());
  const idGenerator = options.idGenerator ?? randomUUID;
  const entryGate = options.entryGate ?? DEFAULT_ENTRY_GATE;
  const exitGate = options.exitGate ?? DEFAULT_EXIT_GATE;

  // Cadena de promesas por instancia: serializa todas las escrituras sin
  // encadenar las lecturas, que no modifican el estado.
  let tail: Promise<void> = Promise.resolve();

  async function readState(): Promise<StoredState> {
    const loaded = await storage.load();
    return loaded === null ? cloneState(EMPTY_STATE) : cloneState(loaded);
  }

  async function transact<T>(
    operation: (state: StoredState) => { state: StoredState; value: T } | Promise<{ state: StoredState; value: T }>,
  ): Promise<T> {
    const run = tail.then(async () => {
      const base = await readState();
      const result = await operation(base);
      assertValidState(result.state);
      await storage.save(result.state);
      return structuredClone(result.value);
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function requireEntryGate(input: EntryInput): Promise<void> {
    const result = await entryGate.evaluate(input);
    if (!result.ok) {
      throw new CuratedMemoryError('gate_denied', result.reason);
    }
  }

  function buildEntryInput(input: ProposeInput): EntryInput {
    const entryInput: EntryInput = {
      kind: input.kind,
      statement: input.statement,
      sources: input.sources,
      approvedBy: input.approvedBy,
      now: now(),
    };
    assertValidEntryInput(entryInput);
    return entryInput;
  }

  async function appendDailyLog(input: {
    readonly text: string;
    readonly sources?: readonly SourceRef[];
  }): Promise<DailyLogEntry> {
    assertValidStatement(input.text, 'text');
    const sources = input.sources ?? [];
    assertValidSources(sources);
    const entry: DailyLogEntry = {
      id: idGenerator(),
      date: now(),
      text: input.text,
      sources: structuredClone(sources),
    };
    return transact((state) => ({
      state: { ...state, dailyLog: [...state.dailyLog, entry] },
      value: entry,
    }));
  }

  async function dailyLog(): Promise<readonly DailyLogEntry[]> {
    const state = await readState();
    return structuredClone(state.dailyLog);
  }

  async function promote(input: ProposeInput): Promise<MemoryRecord> {
    const entryInput = buildEntryInput(input);
    await requireEntryGate(entryInput);
    const record: MemoryRecord = {
      id: idGenerator(),
      kind: entryInput.kind,
      statement: entryInput.statement,
      sources: structuredClone(entryInput.sources),
      approvedBy: entryInput.approvedBy,
      date: entryInput.now,
      version: 1,
      status: 'activa',
      uses: 0,
      hits: 0,
    };
    return transact((state) => ({
      state: { ...state, records: [...state.records, record] },
      value: record,
    }));
  }

  async function replace(
    id: string,
    input: ProposeInput,
  ): Promise<{ previous: MemoryRecord; record: MemoryRecord }> {
    return transact(async (state) => {
      const previous = findRecord(state, id);
      if (previous === undefined) {
        throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
      }
      if (previous.status !== 'activa') {
        throw new CuratedMemoryError('conflict', `El registro ${id} no está activo`);
      }
      const entryInput = buildEntryInput(input);
      await requireEntryGate(entryInput);
      const replaced: MemoryRecord = { ...previous, status: 'reemplazada' };
      const record: MemoryRecord = {
        id: idGenerator(),
        kind: entryInput.kind,
        statement: entryInput.statement,
        sources: structuredClone(entryInput.sources),
        approvedBy: entryInput.approvedBy,
        date: entryInput.now,
        version: previous.version + 1,
        status: 'activa',
        uses: 0,
        hits: 0,
        supersedes: previous.id,
      };
      return {
        state: {
          ...state,
          records: [...state.records.map((item) => (item.id === id ? replaced : item)), record],
        },
        value: { previous: replaced, record },
      };
    });
  }

  async function deprecate(id: string, reason: string): Promise<MemoryRecord> {
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new CuratedMemoryError('invalid_option', 'La razón de deprecación no puede estar vacía');
    }
    return transact((state) => {
      const current = findRecord(state, id);
      if (current === undefined) {
        throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
      }
      if (current.status !== 'activa') {
        throw new CuratedMemoryError('conflict', `El registro ${id} no está activo`);
      }
      const record: MemoryRecord = {
        ...current,
        status: 'deprecada',
        deprecationReason: reason,
      };
      return {
        state: { ...state, records: state.records.map((item) => (item.id === id ? record : item)) },
        value: record,
      };
    });
  }

  async function recordUse(id: string, outcome: 'acierto' | 'fallo'): Promise<MemoryRecord> {
    if (outcome !== 'acierto' && outcome !== 'fallo') {
      throw new CuratedMemoryError('invalid_option', 'outcome debe ser "acierto" o "fallo"');
    }
    return transact((state) => {
      const current = findRecord(state, id);
      if (current === undefined) {
        throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
      }
      if (current.status !== 'activa') {
        throw new CuratedMemoryError('conflict', `El registro ${id} no está activo`);
      }
      const record: MemoryRecord = {
        ...current,
        uses: current.uses + 1,
        hits: current.hits + (outcome === 'acierto' ? 1 : 0),
      };
      return {
        state: { ...state, records: state.records.map((item) => (item.id === id ? record : item)) },
        value: record,
      };
    });
  }

  async function clearReview(id: string): Promise<MemoryRecord> {
    return transact((state) => {
      if (findRecord(state, id) === undefined) {
        throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
      }
      const next = clearReviewInState(state, id);
      const record = findRecord(next, id);
      if (record === undefined) {
        throw new CuratedMemoryError('not_found', `No existe el registro ${id}`);
      }
      return { state: next, value: record };
    });
  }

  async function list(options: ListOptions = {}): Promise<readonly MemoryRecord[]> {
    const state = await readState();
    const records = state.records.filter((record) => {
      if (options.status !== undefined && record.status !== options.status) {
        return false;
      }
      if (options.kind !== undefined && record.kind !== options.kind) {
        return false;
      }
      if (options.includeReviewed === false && record.review !== undefined) {
        return false;
      }
      return true;
    });
    return structuredClone(records);
  }

  async function get(id: string): Promise<MemoryRecord | null> {
    const state = await readState();
    const record = findRecord(state, id);
    return record === undefined ? null : structuredClone(record);
  }

  async function recall(query: string, options: RecallOptions = {}): Promise<readonly MemoryRecord[]> {
    const limit = options.limit ?? 10;
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new CuratedMemoryError('invalid_option', 'limit debe ser un entero mayor que 0');
    }
    const state = await readState();
    const tokens = tokenize(query);
    const currentNow = now();
    const scored: Array<{ record: MemoryRecord; score: RecallScore }> = [];
    for (const record of state.records) {
      if (record.status !== 'activa' || record.review !== undefined) {
        continue;
      }
      // Un error de la puerta se propaga: nunca se transforma en una exclusión.
      const result = await exitGate.evaluate({ record, now: currentNow });
      if (!result.ok) {
        continue;
      }
      scored.push({ record, score: scoreRecord(record, tokens) });
    }
    scored.sort((a, b) => compareScores(b.score, a.score));
    // El log diario es un stream independiente: aunque se ofrezcan
    // includeDailyLog o halfLifeDays, sus entradas nunca se mezclan aquí.
    return structuredClone(scored.slice(0, limit).map((item) => item.record));
  }

  async function checkLineage(observed: readonly ObservedSource[]): Promise<LineageReport> {
    const state = await readState();
    return analyzeLineage(state.records, observed, now());
  }

  async function markForReview(report: LineageReport): Promise<readonly string[]> {
    return transact((state) => {
      const result = applyLineage(state, report);
      return { state: result.state, value: result.markedIds };
    });
  }

  async function renderMarkdown(options: MarkdownOptions = {}): Promise<string> {
    const state = await readState();
    return renderMarkdownFromState(state, { ...options, now: now() });
  }

  async function state(): Promise<StoredState> {
    return readState();
  }

  return {
    storage,
    appendDailyLog,
    dailyLog,
    promote,
    replace,
    deprecate,
    recordUse,
    clearReview,
    list,
    get,
    recall,
    checkLineage,
    markForReview,
    renderMarkdown,
    state,
  };
}
