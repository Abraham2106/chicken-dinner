// Reportes deterministas en JSON y Markdown. El JSON es serializable sin
// secretos: solo contadores, medidas, precio inyectado y alertas.

import { computeCost } from './pricing.ts';
import { requireIso } from './validate.ts';
import type {
  GroupSummary,
  MeterReport,
  PriceTable,
  Snapshot,
  SnapshotFilter,
  WindowAlert,
  WindowStatus,
} from './types.ts';

export interface ReportInput {
  readonly snapshot: Snapshot;
  readonly window: WindowStatus;
  readonly alerts: readonly WindowAlert[];
  readonly generatedAt: string;
  readonly prices?: PriceTable;
  readonly filter?: SnapshotFilter;
}

function group(records: readonly Snapshot['records'][number][], key: (record: Snapshot['records'][number]) => string): GroupSummary[] {
  const map = new Map<string, GroupSummary>();
  for (const record of records) {
    const k = key(record);
    const current = map.get(k);
    if (current === undefined) {
      map.set(k, { key: k, operations: 1, tokens: record.totalTokens });
      continue;
    }
    map.set(k, { key: k, operations: current.operations + 1, tokens: current.tokens + record.totalTokens });
  }
  return [...map.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export function buildReport(input: ReportInput): MeterReport {
  const generatedAt = requireIso(input.generatedAt, 'generatedAt');
  const records = input.snapshot.records;
  const alerts = input.filter?.runId === undefined
    ? [...input.alerts]
    : input.alerts.filter((alert) => alert.runId === input.filter?.runId);
  return {
    schema: 1,
    generatedAt,
    window: input.window,
    tokens: input.snapshot.tokens,
    totalTokens: input.snapshot.totalTokens,
    operations: input.snapshot.operations,
    cache: input.snapshot.cache,
    cost: input.prices === undefined ? null : computeCost(records, input.prices),
    alerts,
    byRun: group(records, (record) => record.runId),
    byProvider: group(records, (record) => record.provider),
    byModel: group(records, (record) => `${record.provider}/${record.model}`),
    byTool: group(records, (record) => record.tool ?? '(sin tool)'),
  };
}

export function toJson(report: MeterReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function escapeText(value: string): string {
  return value.replace(/[|`\r\n]/g, (character) => {
    if (character === '\n') return '\\n';
    if (character === '\r') return '\\r';
    return `\\${character}`;
  });
}

function usd(value: number | null): string {
  return value === null ? 'n/d' : `$${value.toFixed(6)}`;
}

function rate(value: number | null): string {
  return value === null ? 'n/d' : `${(value * 100).toFixed(2)}%`;
}

function table(lines: string[], title: string, rows: readonly GroupSummary[], cost: MeterReport['cost']): void {
  lines.push(`## ${title}`, '');
  lines.push('| clave | operaciones | tokens | USD |');
  lines.push('| --- | ---: | ---: | ---: |');
  for (const row of rows) {
    // El costo se muestra solo cuando hay tabla de precios; el desglose por
    // grupo se mantiene legible incluso sin precios inyectados.
    lines.push(`| ${escapeText(row.key)} | ${row.operations} | ${row.tokens} | ${usd(cost === null ? null : groupUsd(cost, title, row.key))} |`);
  }
  lines.push('');
}

function groupUsd(cost: NonNullable<MeterReport['cost']>, title: string, key: string): number | null {
  const rows = title === 'Por corrida'
    ? cost.byRun
    : title === 'Por proveedor'
      ? cost.byProvider
      : title === 'Por modelo'
        ? cost.byModel
        : cost.byTool;
  return rows.find((row) => row.key === key)?.usd ?? null;
}

export function toMarkdown(report: MeterReport): string {
  const lines: string[] = ['# Medidor de contexto', ''];
  lines.push(`- Generado: ${escapeText(report.generatedAt)}`);
  lines.push(`- Ventana: ${report.window.windowTokens} tokens; umbral ${rate(report.window.threshold)} (regla del 40 %)`);
  lines.push(
    `- Uso de ventana: ${report.window.usedTokens} tokens (${report.window.percent.toFixed(2)}%) — ${report.window.state === 'alert' ? 'ALERTA' : 'OK'}`,
  );
  lines.push(`- Operaciones: ${report.operations}; tokens totales: ${report.totalTokens}`);
  lines.push(
    `- Caché medida: ${rate(report.cache.coverage)} (${report.cache.measuredOperations}/${report.cache.measuredOperations + report.cache.unmeasuredOperations} operaciones); lecturas ${report.cache.reads}, escrituras ${report.cache.writes}, aciertos ${rate(report.cache.hitRate)}`,
  );
  lines.push(`- Costo: ${usd(report.cost === null ? null : report.cost.usd)}${report.cost === null ? ' (sin tabla de precios inyectada)' : ''}`);
  lines.push('');

  table(lines, 'Por corrida', report.byRun, report.cost);
  table(lines, 'Por proveedor', report.byProvider, report.cost);
  table(lines, 'Por modelo', report.byModel, report.cost);
  table(lines, 'Por tool', report.byTool, report.cost);

  lines.push('## Alertas', '');
  if (report.alerts.length === 0) {
    lines.push('- (ninguna)');
  } else {
    for (const alert of report.alerts) {
      lines.push(
        `- ${escapeText(alert.at)} · ${escapeText(alert.runId)}: ${alert.usedTokens}/${alert.windowTokens} tokens (${alert.percent.toFixed(2)}%)`,
      );
    }
  }
  lines.push('');
  return lines.join('\n').trimEnd() + '\n';
}
