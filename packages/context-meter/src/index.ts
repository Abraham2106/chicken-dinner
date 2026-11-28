// API pública del medidor de contexto: dominio, puertos, aritmética, caché
// medida, costos, reportes y fachada. Los fakes viven en `/testing`.

export { CONTEXT_METER_ERROR_CODES, ContextMeterError, isContextMeterError } from './errors.ts';
export type { ContextMeterErrorCode, ContextMeterErrorOptions } from './errors.ts';

export {
  DEFAULT_ALERT_THRESHOLD,
  MILLION,
  TOKEN_KINDS,
} from './types.ts';
export type {
  AlertSink,
  CacheAttribution,
  CacheMeasurement,
  CacheProbe,
  CacheProbeInput,
  CacheSummary,
  Clock,
  CostBreakdown,
  CostRow,
  GroupSummary,
  MeterReport,
  ModelRef,
  PricedModel,
  PricePerMillion,
  PriceTable,
  Snapshot,
  SnapshotFilter,
  TokenCounts,
  TokenKind,
  UsageEvent,
  UsageRecord,
  WindowAlert,
  WindowEvaluation,
  WindowSpec,
  WindowState,
  WindowStatus,
} from './types.ts';

export { systemClock } from './clock.ts';

export { addTokens, emptyTokens, evaluateWindow, toPercent, totalTokens } from './tokens.ts';
export { assertCacheMeasurement, cacheCoverage, cacheHitRate, summarizeCache } from './cache.ts';
export {
  assertPrice,
  calculateCost,
  computeCost,
  createStaticPriceTable,
  roundUsd,
} from './pricing.ts';
export { buildReport, toJson, toMarkdown } from './report.ts';
export type { ReportInput } from './report.ts';

export { createContextMeter } from './meter.ts';
export type { ContextMeter, ContextMeterOptions, ReportOptions } from './meter.ts';
