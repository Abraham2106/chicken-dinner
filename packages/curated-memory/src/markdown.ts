// Render Markdown legible y determinista. El texto libre se escapa para que
// los caracteres de formato no rompan la estructura del documento.

import { CuratedMemoryError } from './errors.ts';
import type { DailyLogEntry, MemoryRecord, SourceRef, StoredState } from './types.ts';

export interface MarkdownOptions {
  readonly includeInactive?: boolean;
  readonly includeDailyLog?: boolean;
  readonly now?: string;
  readonly halfLifeDays?: number;
  readonly sort?: 'recency' | 'reliability';
}

const DAY_MS = 86_400_000;

function escapeText(value: string): string {
  return value.replace(/[|\[\]*`\r\n]/g, (character) => {
    if (character === '\n') {
      return '\\n';
    }
    if (character === '\r') {
      return '\\r';
    }
    return `\\${character}`;
  });
}

function resolveHalfLife(value: number | undefined): number {
  const days = value ?? 7;
  if (typeof days !== 'number' || !Number.isFinite(days) || days <= 0) {
    throw new CuratedMemoryError('invalid_option', 'halfLifeDays debe ser un número mayor que 0');
  }
  return days;
}

function reliability(record: MemoryRecord): number {
  if (record.uses === 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((record.hits / record.uses) * 100)));
}

function ratio(record: MemoryRecord): number {
  return record.uses === 0 ? 0 : record.hits / record.uses;
}

function compareBy(sort: 'recency' | 'reliability'): (a: MemoryRecord, b: MemoryRecord) => number {
  if (sort === 'reliability') {
    return (a, b) =>
      ratio(b) - ratio(a) || b.hits - a.hits || b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
  }
  return (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
}

function sourceLines(lines: string[], sources: readonly SourceRef[]): void {
  for (const source of sources) {
    lines.push(`  - fuente: ${escapeText(source.id)} / ${escapeText(source.sha1)}`);
  }
}

function recordLines(lines: string[], record: MemoryRecord, historical: boolean): void {
  lines.push(`- **[${record.kind}] ${escapeText(record.statement)}**`);
  lines.push(`  - id: ${escapeText(record.id)}`);
  lines.push(`  - v${record.version}`);
  lines.push(`  - fecha: ${escapeText(record.date)}`);
  lines.push(`  - aprobado por: ${escapeText(record.approvedBy)}`);
  lines.push(`  - Usos: ${record.uses}`);
  lines.push(`  - Aciertos: ${record.hits}`);
  lines.push(`  - fiabilidad: ${reliability(record)}%`);
  if (historical) {
    lines.push(`  - estado: ${escapeText(record.status)}`);
    if (record.supersedes !== undefined) {
      lines.push(`  - supersedes: ${escapeText(record.supersedes)}`);
    }
    if (record.deprecationReason !== undefined) {
      lines.push(`  - motivo de deprecación: ${escapeText(record.deprecationReason)}`);
    }
  }
  sourceLines(lines, record.sources);
  if (record.review !== undefined) {
    lines.push(`  - AVISO DE REVISIÓN: ${escapeText(record.review.reason)}`);
    lines.push(`    - desde: ${escapeText(record.review.since)}`);
    for (const detail of record.review.details) {
      const observed = detail.observed === null ? 'null' : escapeText(detail.observed);
      lines.push(
        `    - ${escapeText(detail.sourceId)}: esperado ${escapeText(detail.expected)}, observado ${observed}`,
      );
    }
  }
}

export function dailyLogWeight(entry: DailyLogEntry, now: string, halfLifeDays = 7): number {
  const halfLife = resolveHalfLife(halfLifeDays);
  if (entry === null || typeof entry !== 'object' || typeof entry.date !== 'string') {
    throw new CuratedMemoryError('invalid_option', 'La entrada del log debe tener una fecha de texto');
  }
  if (typeof now !== 'string') {
    throw new CuratedMemoryError('invalid_option', 'now debe ser una fecha ISO de texto');
  }
  const end = Date.parse(now);
  const start = Date.parse(entry.date);
  if (Number.isNaN(end) || Number.isNaN(start)) {
    throw new CuratedMemoryError('invalid_option', 'now y entry.date deben ser fechas ISO válidas');
  }
  if (end < start) {
    return 1;
  }
  const ageDays = (end - start) / DAY_MS;
  return Math.max(0, Math.min(1, Math.pow(2, -ageDays / halfLife)));
}

export function renderMarkdown(state: StoredState, options: MarkdownOptions = {}): string {
  const halfLife = resolveHalfLife(options.halfLifeDays);
  const sort = options.sort ?? 'recency';
  if (sort !== 'recency' && sort !== 'reliability') {
    throw new CuratedMemoryError('invalid_option', 'sort debe ser "recency" o "reliability"');
  }
  const now = options.now ?? new Date().toISOString();
  const lines: string[] = ['# Memoria curada', ''];

  lines.push('## Activas', '');
  const active = state.records.filter((record) => record.status === 'activa').sort(compareBy(sort));
  if (active.length === 0) {
    lines.push('- (ninguna)', '');
  } else {
    for (const record of active) {
      recordLines(lines, record, false);
      lines.push('');
    }
  }

  if (options.includeInactive !== false) {
    lines.push('## Histórico', '');
    const inactive = state.records.filter((record) => record.status !== 'activa').sort(compareBy(sort));
    if (inactive.length === 0) {
      lines.push('- (ninguna)', '');
    } else {
      for (const record of inactive) {
        recordLines(lines, record, true);
        lines.push('');
      }
    }
  }

  if (options.includeDailyLog !== false) {
    lines.push('## Log diario', '');
    if (state.dailyLog.length === 0) {
      lines.push('- (ninguna)', '');
    } else {
      for (const entry of state.dailyLog) {
        const weight = dailyLogWeight(entry, now, halfLife);
        lines.push(`- [${escapeText(entry.date)}] [peso ${weight.toFixed(2)}] ${escapeText(entry.text)}`);
        lines.push(`  - id: ${escapeText(entry.id)}`);
        sourceLines(lines, entry.sources);
        lines.push('');
      }
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
