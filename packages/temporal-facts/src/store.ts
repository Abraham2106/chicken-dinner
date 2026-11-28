// Fachada del dominio sobre un FactStorage inyectable. Toda mutación pasa por
// una cola read-modify-write; las consultas as-of solo leen y devuelven copias.

import { randomUUID } from 'node:crypto';
import { buildDiff, contentChanges } from './diff.ts';
import { TemporalFactsError } from './errors.ts';
import { lockFor } from './lock.ts';
import { asClock, compareIso, monthBefore, weekBefore } from './time.ts';
import {
  EMPTY_STATE,
  type AsOfQuery,
  type AssertFactInput,
  type DiffOptions,
  type Fact,
  type FactDiff,
  type FactStore,
  type FactStoreOptions,
  type ListOptions,
  type StoredState,
} from './types.ts';
import {
  assertFactStatus,
  assertIso,
  assertNonEmptyString,
  assertValidFact,
  assertValidState,
  cloneFact,
  cloneState,
  optionalStringArray,
} from './validate.ts';

function notFound(id: string): TemporalFactsError {
  return new TemporalFactsError('not_found', `No existe el hecho ${id}`);
}

function conflict(message: string): TemporalFactsError {
  return new TemporalFactsError('conflict', message);
}

function sortFacts(facts: readonly Fact[]): readonly Fact[] {
  return [...facts].sort((left, right) => {
    const byRecord = compareIso(left.recordedAt, right.recordedAt);
    if (byRecord !== 0) return byRecord;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
}

export function createFactStore(options: FactStoreOptions): FactStore {
  const storage = options.storage;
  const clock = asClock(options.clock);
  const nextId = options.idGenerator ?? (() => `fact-${randomUUID()}`);
  const enqueue = lockFor(storage);

  function now(): string {
    return assertIso(clock.now(), 'clock.now()', 'invalid_option');
  }

  async function read(): Promise<StoredState> {
    const loaded = await storage.load();
    return loaded === null ? cloneState(EMPTY_STATE) : cloneState(assertValidState(loaded));
  }

  function mutate<T>(task: (facts: Fact[], history: Fact[]) => T | Promise<T>): Promise<T> {
    return enqueue(async () => {
      const state = await read();
      const facts: Fact[] = state.facts.map(cloneFact);
      const history: Fact[] = (state.history ?? []).map(cloneFact);
      const result = await task(facts, history);
      await storage.save(assertValidState({
        schema: 1,
        facts,
        ...(history.length > 0 ? { history } : {}),
      }));
      return result;
    });
  }

  function buildFact(input: AssertFactInput, recordedAt: string, id: string, supersedes: readonly string[]): Fact {
    const subject = assertNonEmptyString(input.subject, 'subject');
    const statement = assertNonEmptyString(input.statement, 'statement');
    const validFrom = assertIso(input.validFrom, 'validFrom');
    const validUntil = input.validUntil === undefined ? undefined : assertIso(input.validUntil, 'validUntil');
    if (validUntil !== undefined && compareIso(validUntil, validFrom) <= 0) {
      throw new TemporalFactsError('invalid_fact', 'validUntil debe ser posterior a validFrom');
    }
    const fact: Fact = {
      id,
      subject,
      statement,
      sources: input.sources,
      confidence: input.confidence,
      validFrom,
      ...(validUntil === undefined ? {} : { validUntil }),
      recordedAt,
      status: 'vigente',
      version: 1,
      supersedes,
      tags: optionalStringArray(input.tags, 'tags'),
    };
    return assertValidFact(fact, 'invalid_fact');
  }

  function insertFact(
    facts: Fact[],
    history: Fact[],
    input: AssertFactInput,
    recordedAt: string,
    forcedSupersedes: readonly string[],
  ): Fact {
    const id = input.id === undefined ? nextId() : assertNonEmptyString(input.id, 'id');
    const declared = optionalStringArray(input.supersedes, 'supersedes');
    const supersedes = [...new Set([...declared, ...forcedSupersedes])];
    if (supersedes.includes(id)) throw conflict('un hecho no puede reemplazarse a sí mismo');
    const fact = buildFact(input, recordedAt, id, supersedes);

    if (facts.some((existing) => existing.id === fact.id)) throw conflict(`Ya existe el hecho ${fact.id}`);

    for (const previousId of supersedes) {
      const index = facts.findIndex((existing) => existing.id === previousId);
      if (index < 0) throw notFound(previousId);
      const previous = facts[index];
      if (previous === undefined) throw notFound(previousId);
      if (previous.endedAt !== undefined) throw conflict(`El hecho ${previousId} ya estaba cerrado`);
      if (previous.subject !== fact.subject) throw conflict('un reemplazo debe conservar el subject');
      // La versión anterior se guarda tal como se creía hasta este instante.
      history.push(assertValidFact({ ...previous, endedAt: recordedAt }, 'invalid_fact', true));
      facts[index] = assertValidFact({
        ...previous,
        recordedAt,
        status: 'reemplazado',
        endedAt: recordedAt,
        supersededBy: fact.id,
        version: previous.version + 1,
      }, 'invalid_fact');
    }

    facts.push(fact);
    return cloneFact(fact);
  }

  const asOfImpl = async (query: AsOfQuery): Promise<readonly Fact[]> => {
    const beliefCutoff = assertIso(query.asOf, 'asOf', 'invalid_query');
    const worldInstant = query.at === undefined ? beliefCutoff : assertIso(query.at, 'at', 'invalid_query');
    const subject = query.subject === undefined
      ? undefined
      : assertNonEmptyString(query.subject, 'subject', 'invalid_query');
    const state = await read();
    const versions = [...state.facts, ...(state.history ?? [])];
    const believed = new Map<string, Fact>();

    for (const fact of versions) {
      if (subject !== undefined && fact.subject !== subject) continue;
      if (compareIso(fact.recordedAt, beliefCutoff) > 0) continue;
      if (fact.endedAt !== undefined && compareIso(fact.endedAt, beliefCutoff) <= 0) continue;
      if (compareIso(fact.validFrom, worldInstant) > 0) continue;
      if (fact.validUntil !== undefined && compareIso(fact.validUntil, worldInstant) <= 0) continue;
      const current = believed.get(fact.id);
      if (current === undefined || fact.version > current.version) believed.set(fact.id, fact);
    }

    return sortFacts([...believed.values()]).map(cloneFact);
  };

  const anchorNow = (anchor: string | undefined): string =>
    anchor === undefined ? now() : assertIso(anchor, 'anchor', 'invalid_query');

  const diffImpl = async (
    from: string,
    to: string,
    options: DiffOptions = {},
  ): Promise<FactDiff> => {
    const left = assertIso(from, 'from', 'invalid_query');
    const right = assertIso(to, 'to', 'invalid_query');
    if (compareIso(left, right) > 0) throw new TemporalFactsError('invalid_query', 'from debe ser anterior o igual a to');
    const atFrom = options.atFrom === undefined ? left : assertIso(options.atFrom, 'atFrom', 'invalid_query');
    const atTo = options.atTo === undefined ? right : assertIso(options.atTo, 'atTo', 'invalid_query');
    const subject = options.subject === undefined
      ? undefined
      : assertNonEmptyString(options.subject, 'subject', 'invalid_query');

    const before = await asOfImpl({ asOf: left, at: atFrom, ...(subject === undefined ? {} : { subject }) });
    const after = await asOfImpl({ asOf: right, at: atTo, ...(subject === undefined ? {} : { subject }) });
    const diff = buildDiff(before, after, left, right, atFrom, atTo);

    // Un reemplazo es además un cambio de contenido del mismo asunto: se
    // reporta en `changed` aunque el hecho new tenga id propio (altas/bajas).
    const priorById = new Map(before.map((fact) => [fact.id, fact]));
    const changes = new Map(diff.changed.map((change) => [change.id, change]));
    for (const fact of after) {
      for (const previousId of fact.supersedes) {
        const previous = priorById.get(previousId);
        if (previous === undefined || changes.has(fact.id)) continue;
        const fields = contentChanges(previous, fact);
        if (fields.length > 0) changes.set(fact.id, { id: fact.id, before: previous, after: fact, fields });
      }
    }

    return {
      ...diff,
      changed: [...changes.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    };
  };

  return {
    name: 'fact-store',

    assertFact(input: AssertFactInput): Promise<Fact> {
      return mutate((facts, history) => insertFact(facts, history, input, now(), []));
    },

    supersede(id: string, input: AssertFactInput): Promise<Fact> {
      return mutate((facts, history) => {
        const targetId = assertNonEmptyString(id, 'id');
        const target = facts.find((fact) => fact.id === targetId);
        if (target === undefined) throw notFound(targetId);
        const subject = assertNonEmptyString(input.subject, 'subject');
        if (subject !== target.subject) throw conflict('un reemplazo debe conservar el subject');
        return insertFact(facts, history, input, now(), [targetId]);
      });
    },

    deprecate(id: string, reason: string): Promise<Fact> {
      return mutate((facts, history) => {
        const targetId = assertNonEmptyString(id, 'id');
        const message = assertNonEmptyString(reason, 'reason');
        const index = facts.findIndex((fact) => fact.id === targetId);
        if (index < 0) throw notFound(targetId);
        const target = facts[index];
        if (target === undefined) throw notFound(targetId);
        if (target.endedAt !== undefined) throw conflict(`El hecho ${targetId} ya estaba cerrado`);
        const deprecatedAt = now();
        history.push(assertValidFact({ ...target, endedAt: deprecatedAt }, 'invalid_fact', true));
        const deprecated: Fact = {
          ...target,
          recordedAt: deprecatedAt,
          status: 'deprecado',
          endedAt: deprecatedAt,
          deprecationReason: message,
          version: target.version + 1,
        };
        facts[index] = assertValidFact(deprecated, 'invalid_fact');
        return cloneFact(deprecated);
      });
    },

    async get(id: string): Promise<Fact> {
      const targetId = assertNonEmptyString(id, 'id');
      const fact = (await read()).facts.find((item) => item.id === targetId);
      if (fact === undefined) throw notFound(targetId);
      return cloneFact(fact);
    },

    async list(options: ListOptions = {}): Promise<readonly Fact[]> {
      const subject = options.subject === undefined
        ? undefined
        : assertNonEmptyString(options.subject, 'subject', 'invalid_query');
      const status = options.status === undefined ? undefined : assertFactStatus(options.status, 'invalid_query');
      const facts = (await read()).facts.filter((fact) => {
        if (subject !== undefined && fact.subject !== subject) return false;
        if (status !== undefined && fact.status !== status) return false;
        if (options.activeOnly === true && fact.endedAt !== undefined) return false;
        return true;
      });
      return sortFacts(facts).map(cloneFact);
    },

    asOf: asOfImpl,

    diff: diffImpl,

    async weeklyDiff(anchor?: string): Promise<FactDiff> {
      const end = anchorNow(anchor);
      return diffImpl(weekBefore(end), end);
    },

    async believedAMonthAgo(anchor?: string): Promise<readonly Fact[]> {
      return asOfImpl({ asOf: monthBefore(anchorNow(anchor)) });
    },

    async state(): Promise<StoredState> {
      return cloneState(await read());
    },
  };
}
