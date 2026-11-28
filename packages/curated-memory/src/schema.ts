// Validación pura del estado de la memoria curada. Ninguna función toca disco
// ni red: comprueba la forma de los datos y lanza CuratedMemoryError en español.

import { CuratedMemoryError } from './errors.ts';
import type { EntryInput, MemoryRecord, RecordKind, RecordStatus, SourceRef, StoredState } from './types.ts';
import { RECORD_KINDS, RECORD_STATUSES, SHA1_PATTERN } from './types.ts';

function fail(message: string): never {
  throw new CuratedMemoryError('invalid_record', message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === 'string' && (RECORD_KINDS as readonly string[]).includes(value);
}

function isRecordStatus(value: unknown): value is RecordStatus {
  return typeof value === 'string' && (RECORD_STATUSES as readonly string[]).includes(value);
}

function assertSha1Value(value: unknown, where: string): void {
  if (typeof value !== 'string' || !SHA1_PATTERN.test(value)) {
    fail(`${where}: el sha1 debe tener 40 caracteres hexadecimales en minúsculas`);
  }
}

function assertStatementValue(text: unknown, field: string): void {
  if (!isNonEmptyText(text)) {
    fail(`${field} no puede estar vacío`);
  }
}

function assertSourceValue(value: unknown, where: string): void {
  if (!isObject(value)) {
    fail(`${where}: la fuente debe ser un objeto`);
  }
  if (!isNonEmptyText(value['id'])) {
    fail(`${where}: el id de la fuente no puede estar vacío`);
  }
  assertSha1Value(value['sha1'], `${where}: la fuente`);
  const label = value['label'];
  if (label !== undefined && typeof label !== 'string') {
    fail(`${where}: la etiqueta de la fuente debe ser texto`);
  }
}

function assertSourcesValue(value: unknown, where: string): void {
  if (!Array.isArray(value)) {
    fail(`${where} debe ser un arreglo de fuentes`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const source: unknown = value[i];
    if (source === undefined) {
      fail(`${where}[${i}]: la fuente no está definida`);
    }
    assertSourceValue(source, `${where}[${i}]`);
  }
}

function assertCount(value: unknown, field: string, min: number): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    fail(`${field} debe ser un entero mayor o igual que ${min}`);
  }
}

function assertOptionalText(value: unknown, field: string): void {
  if (value !== undefined && !isNonEmptyText(value)) {
    fail(`${field} debe ser texto no vacío cuando está presente`);
  }
}

function assertReviewValue(value: unknown, where: string): void {
  if (!isObject(value)) {
    fail(`${where}: review debe ser un objeto`);
  }
  if (!isNonEmptyText(value['reason'])) {
    fail(`${where}: review.reason no puede estar vacío`);
  }
  if (!isIsoDate(value['since'])) {
    fail(`${where}: review.since debe ser una fecha ISO válida`);
  }
  const details: unknown = value['details'];
  if (!Array.isArray(details)) {
    fail(`${where}: review.details debe ser un arreglo`);
  }
  for (let i = 0; i < details.length; i += 1) {
    const detail: unknown = details[i];
    const label = `${where}: review.details[${i}]`;
    if (!isObject(detail)) {
      fail(`${label} debe ser un objeto`);
    }
    if (!isNonEmptyText(detail['sourceId'])) {
      fail(`${label}.sourceId no puede estar vacío`);
    }
    if (!isNonEmptyText(detail['expected'])) {
      fail(`${label}.expected no puede estar vacío`);
    }
    const observed = detail['observed'];
    if (observed !== null && typeof observed !== 'string') {
      fail(`${label}.observed debe ser texto o null`);
    }
  }
}

function assertRecordValue(value: unknown, index: number, seenIds: Set<string>): void {
  const where = `registro ${index}`;
  if (!isObject(value)) {
    fail(`${where}: debe ser un objeto`);
  }
  const id = value['id'];
  if (!isNonEmptyText(id)) {
    fail(`${where}: el id no puede estar vacío`);
  }
  if (seenIds.has(id)) {
    fail(`${where}: el id está duplicado`);
  }
  seenIds.add(id);
  if (!isRecordKind(value['kind'])) {
    fail(`${where}: kind debe ser "hecho" o "juicio"`);
  }
  assertStatementValue(value['statement'], `${where}: statement`);
  assertSourcesValue(value['sources'], `${where}: sources`);
  if (!isNonEmptyText(value['approvedBy'])) {
    fail(`${where}: approvedBy no puede estar vacío`);
  }
  if (!isIsoDate(value['date'])) {
    fail(`${where}: date debe ser una fecha ISO válida`);
  }
  assertCount(value['version'], `${where}: version`, 1);
  if (!isRecordStatus(value['status'])) {
    fail(`${where}: status debe ser "activa", "reemplazada" o "deprecada"`);
  }
  assertCount(value['uses'], `${where}: uses`, 0);
  assertCount(value['hits'], `${where}: hits`, 0);
  const uses = value['uses'];
  const hits = value['hits'];
  if (typeof uses === 'number' && typeof hits === 'number' && hits > uses) {
    fail(`${where}: hits no puede ser mayor que uses`);
  }
  assertOptionalText(value['supersedes'], `${where}: supersedes`);
  assertOptionalText(value['deprecationReason'], `${where}: deprecationReason`);
  const review = value['review'];
  if (review !== undefined) {
    assertReviewValue(review, where);
  }
}

export function assertValidSha1(sha1: string): void {
  assertSha1Value(sha1, 'sha1');
}

export function assertValidSource(source: SourceRef): void {
  assertSourceValue(source, 'fuente');
}

export function assertValidSources(sources: readonly SourceRef[]): void {
  assertSourcesValue(sources, 'sources');
}

export function assertValidStatement(text: string, field: string): void {
  assertStatementValue(text, field);
}

export function assertValidEntryInput(input: EntryInput): void {
  const value: unknown = input;
  if (!isObject(value)) {
    fail('La entrada debe ser un objeto');
  }
  if (!isRecordKind(value['kind'])) {
    fail('kind debe ser "hecho" o "juicio"');
  }
  assertStatementValue(value['statement'], 'statement');
  assertSourcesValue(value['sources'], 'sources');
  if (!isNonEmptyText(value['approvedBy'])) {
    fail('approvedBy no puede estar vacío');
  }
  if (!isIsoDate(value['now'])) {
    fail('now debe ser una fecha ISO válida');
  }
}

export function assertValidState(state: StoredState): void {
  const value: unknown = state;
  if (!isObject(value)) {
    fail('El estado debe ser un objeto');
  }
  if (value['schema'] !== 1) {
    fail('El esquema del estado debe ser 1');
  }
  const dailyLog: unknown = value['dailyLog'];
  const records: unknown = value['records'];
  if (!Array.isArray(dailyLog)) {
    fail('dailyLog debe ser un arreglo');
  }
  if (!Array.isArray(records)) {
    fail('records debe ser un arreglo');
  }

  const seenLogIds = new Set<string>();
  for (let i = 0; i < dailyLog.length; i += 1) {
    const entry: unknown = dailyLog[i];
    const where = `entrada del log ${i}`;
    if (!isObject(entry)) {
      fail(`${where}: debe ser un objeto`);
    }
    const id = entry['id'];
    if (!isNonEmptyText(id)) {
      fail(`${where}: el id no puede estar vacío`);
    }
    if (seenLogIds.has(id)) {
      fail(`${where}: el id está duplicado`);
    }
    seenLogIds.add(id);
    if (!isIsoDate(entry['date'])) {
      fail(`${where}: date debe ser una fecha ISO válida`);
    }
    assertStatementValue(entry['text'], `${where}: text`);
    assertSourcesValue(entry['sources'], `${where}: sources`);
  }

  const seenRecordIds = new Set<string>();
  for (let i = 0; i < records.length; i += 1) {
    assertRecordValue(records[i], i, seenRecordIds);
  }
}

export function cloneState(state: StoredState): StoredState {
  return JSON.parse(JSON.stringify(state)) as StoredState;
}

export function findRecord(state: StoredState, id: string): MemoryRecord | undefined {
  return state.records.find((record) => record.id === id);
}
