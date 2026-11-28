// Validación estructural de hechos y estado persistido. Se usa tanto al crear
// hechos (invalid_fact / invalid_query) como al cargar almacenamiento (corrupt).

import { TemporalFactsError, type TemporalFactsErrorCode } from './errors.ts';
import { FACT_STATUSES, type Fact, type FactStatus, type SourceCitation, type StoredState } from './types.ts';

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(code: TemporalFactsErrorCode, message: string): never {
  throw new TemporalFactsError(code, message);
}

/** Acepta ISO 8601 UTC canónico con milisegundos; rechaza fechas normalizadas por Date. */
export function assertIso(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): string {
  if (typeof value !== 'string' || !ISO_PATTERN.test(value)) {
    fail(code, `${field} debe ser ISO 8601 UTC con milisegundos (YYYY-MM-DDTHH:mm:ss.sssZ)`);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed) || new Date(parsed).toISOString() !== value) {
    fail(code, `${field} no es una fecha ISO 8601 válida`);
  }
  return value;
}

export function optionalIso(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): string | undefined {
  if (value === undefined) return undefined;
  return assertIso(value, field, code);
}

export function assertNonEmptyString(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(code, `${field} debe ser una cadena no vacía`);
  }
  return value;
}

export function optionalString(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): string | undefined {
  if (value === undefined) return undefined;
  return assertNonEmptyString(value, field, code);
}

export function assertConfidence(value: unknown, code: TemporalFactsErrorCode = 'invalid_fact'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    fail(code, 'confidence debe ser un número finito entre 0 y 1');
  }
  return value;
}

export function assertStringArray(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): readonly string[] {
  if (!Array.isArray(value)) fail(code, `${field} debe ser una lista de cadenas`);
  const items: readonly unknown[] = value;
  return items.map((item: unknown, index: number) => assertNonEmptyString(item, `${field}[${index}]`, code));
}

export function optionalStringArray(value: unknown, field: string, code: TemporalFactsErrorCode = 'invalid_fact'): readonly string[] {
  if (value === undefined) return [];
  return assertStringArray(value, field, code);
}

export function assertSourceCitation(value: unknown, code: TemporalFactsErrorCode = 'invalid_fact'): SourceCitation {
  if (!isRecord(value)) fail(code, 'cada fuente debe ser un objeto con id y label');
  const id = assertNonEmptyString(value.id, 'sources[].id', code);
  const label = assertNonEmptyString(value.label, 'sources[].label', code);
  const url = optionalString(value.url, 'sources[].url', code);
  const sha1 = optionalString(value.sha1, 'sources[].sha1', code);
  return {
    id,
    label,
    ...(url === undefined ? {} : { url }),
    ...(sha1 === undefined ? {} : { sha1 }),
  };
}

export function assertSources(value: unknown, code: TemporalFactsErrorCode = 'invalid_fact'): readonly SourceCitation[] {
  if (!Array.isArray(value) || value.length === 0) fail(code, 'sources debe tener al menos una fuente citada');
  const items: readonly unknown[] = value;
  return items.map((item: unknown) => assertSourceCitation(item, code));
}

export function assertFactStatus(value: unknown, code: TemporalFactsErrorCode = 'invalid_fact'): FactStatus {
  if (typeof value !== 'string' || !(FACT_STATUSES as readonly string[]).includes(value)) {
    fail(code, `status debe ser uno de ${FACT_STATUSES.join(', ')}`);
  }
  return value as FactStatus;
}

/** Valida un hecho completo, incluyendo invariantes entre fechas y estado. */
export function assertValidFact(value: unknown, code: TemporalFactsErrorCode = 'corrupt', historical = false): Fact {
  if (!isRecord(value)) fail(code, 'el hecho debe ser un objeto');
  const id = assertNonEmptyString(value.id, 'id', code);
  const subject = assertNonEmptyString(value.subject, 'subject', code);
  const statement = assertNonEmptyString(value.statement, 'statement', code);
  const sources = assertSources(value.sources, code);
  const confidence = assertConfidence(value.confidence, code);
  const validFrom = assertIso(value.validFrom, 'validFrom', code);
  const validUntil = optionalIso(value.validUntil, 'validUntil', code);
  const recordedAt = assertIso(value.recordedAt, 'recordedAt', code);
  const status = assertFactStatus(value.status, code);
  const version = value.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    fail(code, 'version debe ser un entero positivo');
  }
  const endedAt = optionalIso(value.endedAt, 'endedAt', code);
  const deprecationReason = optionalString(value.deprecationReason, 'deprecationReason', code);
  const supersedes = assertStringArray(value.supersedes, 'supersedes', code);
  const supersededBy = optionalString(value.supersededBy, 'supersededBy', code);
  const tags = optionalStringArray(value.tags, 'tags', code);

  if (validUntil !== undefined && Date.parse(validUntil) <= Date.parse(validFrom)) {
    fail(code, 'validUntil debe ser posterior a validFrom');
  }
  if (endedAt !== undefined && Date.parse(endedAt) < Date.parse(recordedAt)) {
    fail(code, 'endedAt no puede ser anterior a recordedAt');
  }
  if (historical) {
    // Una versión histórica es exactamente lo que se creía antes de la transición:
    // sigue vigente y lleva endedAt en el instante en que fue reemplazada.
    if (status !== 'vigente' || endedAt === undefined) {
      fail(code, 'una versión histórica debe estar vigente y tener endedAt');
    }
  } else if (status === 'vigente' && endedAt !== undefined) {
    fail(code, 'un hecho vigente no puede tener endedAt');
  } else if (status !== 'vigente' && endedAt === undefined) {
    fail(code, 'un hecho cerrado debe tener endedAt');
  }
  if (new Set(supersedes).size !== supersedes.length) {
    fail(code, 'supersedes no puede repetir identificadores');
  }

  return {
    id,
    subject,
    statement,
    sources,
    confidence,
    validFrom,
    ...(validUntil === undefined ? {} : { validUntil }),
    recordedAt,
    status,
    version,
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(deprecationReason === undefined ? {} : { deprecationReason }),
    supersedes,
    ...(supersededBy === undefined ? {} : { supersededBy }),
    tags,
  };
}

export function assertValidState(value: unknown): StoredState {
  if (!isRecord(value)) fail('corrupt', 'el estado debe ser un objeto');
  if (value.schema !== 1) fail('corrupt', 'el esquema del estado debe ser 1');
  if (!Array.isArray(value.facts)) fail('corrupt', 'facts debe ser una lista');
  const items: readonly unknown[] = value.facts;
  const facts = items.map((item: unknown) => assertValidFact(item, 'corrupt'));

  let historyItems: readonly unknown[] = [];
  if (value.history !== undefined) {
    if (!Array.isArray(value.history)) fail('corrupt', 'history debe ser una lista');
    historyItems = value.history;
  }
  const history = historyItems.map((item: unknown) => assertValidFact(item, 'corrupt', true));

  const currentVersions = new Map<string, number>();
  for (const fact of facts) {
    if (currentVersions.has(fact.id)) fail('corrupt', `id duplicado en el estado: ${fact.id}`);
    currentVersions.set(fact.id, fact.version);
  }
  const seenVersions = new Set<string>();
  for (const fact of [...facts, ...history]) {
    const key = `${fact.id}#${fact.version}`;
    if (seenVersions.has(key)) fail('corrupt', `versión duplicada en el estado: ${key}`);
    seenVersions.add(key);
  }
  for (const old of history) {
    const current = currentVersions.get(old.id);
    if (current === undefined || current <= old.version) {
      fail('corrupt', `la versión histórica ${old.id}#${old.version} no precede a la actual`);
    }
  }

  return {
    schema: 1,
    facts,
    ...(history.length > 0 ? { history } : {}),
  };
}

export function cloneFact(fact: Fact): Fact {
  return {
    ...fact,
    sources: fact.sources.map((source) => ({ ...source })),
    supersedes: [...fact.supersedes],
    tags: [...fact.tags],
  };
}

export function cloneState(state: StoredState): StoredState {
  return {
    schema: 1,
    facts: state.facts.map(cloneFact),
    ...(state.history === undefined ? {} : { history: state.history.map(cloneFact) }),
  };
}
