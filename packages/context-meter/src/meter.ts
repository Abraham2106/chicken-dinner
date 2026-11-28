// Fachada del medidor: contador acumulable por corrida, modelo, proveedor y
// tool. El reloj, la sonda de caché, el tamaño de ventana, el umbral, el
// generador de ids y el destino de alertas son puertos inyectables.

import { assertCacheMeasurement, summarizeCache } from './cache.ts';
import { systemClock } from './clock.ts';
import { ContextMeterError } from './errors.ts';
import { computeCost } from './pricing.ts';
import { buildReport, toJson, toMarkdown } from './report.ts';
import { addTokens, emptyTokens, evaluateWindow, totalTokens } from './tokens.ts';
import { requireCount, requireFraction, requireIso, requireText } from './validate.ts';
import { DEFAULT_ALERT_THRESHOLD } from './types.ts';
import type {
  AlertSink,
  CacheMeasurement,
  CacheProbe,
  Clock,
  CostBreakdown,
  MeterReport,
  PriceTable,
  Snapshot,
  SnapshotFilter,
  UsageEvent,
  UsageRecord,
  WindowAlert,
  WindowSpec,
  WindowStatus,
} from './types.ts';

export interface ContextMeterOptions {
  readonly windowTokens?: number;
  readonly windows?: readonly WindowSpec[];
  readonly alertThreshold?: number;
  readonly clock?: Clock;
  readonly cacheProbe?: CacheProbe;
  readonly alertSink?: AlertSink;
  readonly idGenerator?: () => string;
}

export interface ReportOptions {
  readonly prices?: PriceTable;
  readonly filter?: SnapshotFilter;
  readonly now?: string;
}

export interface ContextMeter {
  record(event: UsageEvent): Promise<UsageRecord>;
  snapshot(filter?: SnapshotFilter): Snapshot;
  window(filter?: SnapshotFilter): WindowStatus;
  cost(prices: PriceTable, filter?: SnapshotFilter): CostBreakdown;
  report(options?: ReportOptions): MeterReport;
  toJson(options?: ReportOptions): string;
  toMarkdown(options?: ReportOptions): string;
  alerts(): readonly WindowAlert[];
  resetRun(runId?: string): void;
}

function validateWindowSpec(value: WindowSpec, at: number): WindowSpec {
  if (value === null || typeof value !== 'object') {
    throw new ContextMeterError('invalid_option', `windows[${at}] debe ser un objeto`);
  }
  const tokens = requireCount(value.tokens, `windows[${at}].tokens`);
  if (tokens === 0) throw new ContextMeterError('invalid_option', `windows[${at}].tokens debe ser positivo`);
  return {
    provider: value.provider === undefined ? undefined : requireText(value.provider, `windows[${at}].provider`),
    model: value.model === undefined ? undefined : requireText(value.model, `windows[${at}].model`),
    tokens,
  };
}

function matches(record: UsageRecord, filter: SnapshotFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (filter.runId !== undefined && record.runId !== filter.runId) return false;
  if (filter.provider !== undefined && record.provider !== filter.provider) return false;
  if (filter.model !== undefined && record.model !== filter.model) return false;
  if (filter.tool !== undefined && record.tool !== filter.tool) return false;
  return true;
}

function copyRecord(record: UsageRecord): UsageRecord {
  return {
    ...record,
    tokens: { ...record.tokens },
    cache: { ...record.cache },
  };
}

export function createContextMeter(options: ContextMeterOptions = {}): ContextMeter {
  const threshold = requireFraction(options.alertThreshold ?? DEFAULT_ALERT_THRESHOLD, 'alertThreshold');
  const clock = options.clock ?? systemClock;
  const cacheProbe: CacheProbe | undefined = options.cacheProbe;
  const alertSink: AlertSink | undefined = options.alertSink;
  const windows = (options.windows ?? []).map(validateWindowSpec);
  let fallbackWindow = options.windowTokens === undefined ? null : requireCount(options.windowTokens, 'windowTokens');
  if (fallbackWindow === 0) throw new ContextMeterError('invalid_option', 'windowTokens debe ser positivo');
  if (fallbackWindow === null) {
    // Solo el comodín global puede actuar como ventana agregada: inferirla de
    // una regla específica sería inventar el denominador del porcentaje.
    const wildcard = windows.find((spec) => (spec.provider ?? '*') === '*' && (spec.model ?? '*') === '*');
    fallbackWindow = wildcard?.tokens ?? null;
  }
  if (fallbackWindow === null && windows.length === 0) {
    throw new ContextMeterError('invalid_option', 'Configura windowTokens o windows para medir el % de ventana');
  }

  let nextId = 1;
  const generator = options.idGenerator;
  const records: UsageRecord[] = [];
  const alerts: WindowAlert[] = [];
  const latched = new Set<string>();

  const resolveWindow = (provider: string, model: string): number => {
    let best: WindowSpec | undefined;
    let bestScore = -1;
    for (const spec of windows) {
      const specProvider = spec.provider ?? '*';
      const specModel = spec.model ?? '*';
      if (specProvider !== '*' && specProvider !== provider) continue;
      if (specModel !== '*' && specModel !== model) continue;
      const score = (specProvider === '*' ? 0 : 2) + (specModel === '*' ? 0 : 1);
      if (score > bestScore) {
        best = spec;
        bestScore = score;
      }
    }
    if (best !== undefined) return best.tokens;
    if (fallbackWindow !== null) return fallbackWindow;
    throw new ContextMeterError('not_found', `Sin tamaño de ventana para ${provider}/${model}`);
  };

  const windowFor = (filter?: SnapshotFilter): WindowStatus => {
    const snapshot = meter.snapshot(filter);
    const provider = filter?.provider;
    const model = filter?.model;
    let size: number;
    if (provider !== undefined && model !== undefined) {
      size = resolveWindow(provider, model);
    } else {
      if (fallbackWindow === null) {
        throw new ContextMeterError(
          'invalid_option',
          'Sin ventana agregada: filtra por provider y model o configura windowTokens / windows con comodín global',
        );
      }
      size = fallbackWindow;
    }
    const evaluation = evaluateWindow(snapshot.tokens, size, threshold);
    const crossedAt = filter?.runId === undefined
      ? null
      : alerts.find((alert) => alert.runId === filter.runId)?.at ?? null;
    return { ...evaluation, crossedAt };
  };

  async function measure(event: UsageEvent, at: string): Promise<CacheMeasurement | null> {
    if (event.cache !== undefined) return assertCacheMeasurement(event.cache, 'event.cache');
    if (cacheProbe === undefined) return null;
    let observed: CacheMeasurement | null;
    try {
      observed = await cacheProbe.measure({
        runId: event.runId,
        provider: event.provider,
        model: event.model,
        tool: event.tool,
        now: at,
      });
    } catch (cause) {
      throw new ContextMeterError('measurement_failed', `La sonda "${cacheProbe.name}" falló`, { cause });
    }
    return observed === null ? null : assertCacheMeasurement(observed, 'cacheProbe.measure()');
  }

  const meter: ContextMeter = {
    async record(event: UsageEvent): Promise<UsageRecord> {
      if (event === null || typeof event !== 'object' || Array.isArray(event)) {
        throw new ContextMeterError('invalid_option', 'event debe ser un objeto');
      }
      const runId = requireText(event.runId, 'event.runId');
      const provider = requireText(event.provider, 'event.provider');
      const model = requireText(event.model, 'event.model');
      const tool = event.tool === undefined ? null : requireText(event.tool, 'event.tool');
      const at = requireIso(event.at ?? clock.now(), 'event.at');
      const input = requireCount(event.input, 'event.input');
      const output = requireCount(event.output, 'event.output');
      resolveWindow(provider, model);
      const measurement = await measure(event, at);
      const tokens = {
        input,
        output,
        cacheRead: measurement?.reads ?? 0,
        cacheWrite: measurement?.writes ?? 0,
      };
      const entry: UsageRecord = {
        id: requireText(generator === undefined ? `u${nextId++}` : generator(), 'idGenerator()'),
        runId,
        provider,
        model,
        tool,
        at,
        tokens,
        totalTokens: totalTokens(tokens),
        cache: {
          measured: measurement !== null,
          source: measurement?.source ?? null,
          at: measurement?.at ?? null,
        },
      };
      records.push(entry);

      const status = windowFor({ runId, provider, model });
      if (status.state === 'alert' && !latched.has(runId)) {
        const alert: WindowAlert = {
          runId,
          at,
          usedTokens: status.usedTokens,
          windowTokens: status.windowTokens,
          ratio: status.ratio,
          percent: status.percent,
          threshold: status.threshold,
        };
        latched.add(runId);
        alerts.push(alert);
        if (alertSink !== undefined) {
          try {
            await alertSink.emit(alert);
          } catch (cause) {
            throw new ContextMeterError('sink_failed', `El destino de alertas falló para ${runId}`, { cause });
          }
        }
      }
      return copyRecord(entry);
    },

    snapshot(filter?: SnapshotFilter): Snapshot {
      const selected = records.filter((record) => matches(record, filter)).map(copyRecord);
      const tokens = selected.reduce((sum, record) => addTokens(sum, record.tokens), emptyTokens());
      const measuredOperations = selected.filter((record) => record.cache.measured).length;
      return {
        records: selected,
        tokens,
        totalTokens: totalTokens(tokens),
        operations: selected.length,
        cache: summarizeCache(tokens, measuredOperations, selected.length - measuredOperations),
      };
    },

    window(filter?: SnapshotFilter): WindowStatus {
      return windowFor(filter);
    },

    cost(prices: PriceTable, filter?: SnapshotFilter): CostBreakdown {
      return computeCost(records.filter((record) => matches(record, filter)), prices);
    },

    report(options: ReportOptions = {}): MeterReport {
      const generatedAt = requireIso(options.now ?? clock.now(), 'options.now');
      return buildReport({
        snapshot: meter.snapshot(options.filter),
        window: windowFor(options.filter),
        alerts,
        generatedAt,
        prices: options.prices,
        filter: options.filter,
      });
    },

    toJson(options?: ReportOptions): string {
      return toJson(meter.report(options));
    },

    toMarkdown(options?: ReportOptions): string {
      return toMarkdown(meter.report(options));
    },

    alerts(): readonly WindowAlert[] {
      return alerts.map((alert) => ({ ...alert }));
    },

    resetRun(runId?: string): void {
      if (runId === undefined) {
        records.length = 0;
        latched.clear();
        return;
      }
      const id = requireText(runId, 'runId');
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index]?.runId === id) records.splice(index, 1);
      }
      latched.delete(id);
    },
  };

  return meter;
}
