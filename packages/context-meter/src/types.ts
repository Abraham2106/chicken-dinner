// Contrato público del medidor de contexto: reloj, tokens, evidencia de caché,
// puertos de sonda y alertas, precios inyectados y formatos de reporte.

export const TOKEN_KINDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

export const DEFAULT_ALERT_THRESHOLD = 0.4;
export const MILLION = 1_000_000;

export interface Clock {
  now(): string;
}

export interface TokenCounts {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface ModelRef {
  readonly provider: string;
  readonly model: string;
}

/** Medición real de caché, traída por el llamador desde el proveedor o una sonda. */
export interface CacheMeasurement {
  readonly source: string;
  readonly reads: number;
  readonly writes: number;
  readonly at: string;
}

export interface CacheProbeInput extends ModelRef {
  readonly runId: string;
  readonly tool?: string;
  readonly now: string;
}

/**
 * Puerto de medición de caché. `null` significa "no hay medición", nunca
 * "cero tokens de caché": el medidor no estima ni rellena el dato.
 */
export interface CacheProbe {
  readonly name: string;
  measure(input: CacheProbeInput): Promise<CacheMeasurement | null> | CacheMeasurement | null;
}

/** `input` excluye los tokens ya contados en cacheRead/cacheWrite. */
export interface UsageEvent extends ModelRef {
  readonly runId: string;
  readonly tool?: string;
  readonly input: number;
  readonly output: number;
  readonly cache?: CacheMeasurement;
  readonly at?: string;
}

export interface CacheAttribution {
  readonly measured: boolean;
  readonly source: string | null;
  readonly at: string | null;
}

export interface UsageRecord {
  readonly id: string;
  readonly runId: string;
  readonly provider: string;
  readonly model: string;
  readonly tool: string | null;
  readonly at: string;
  readonly tokens: TokenCounts;
  readonly totalTokens: number;
  readonly cache: CacheAttribution;
}

export interface CacheSummary {
  readonly reads: number;
  readonly writes: number;
  readonly measuredOperations: number;
  readonly unmeasuredOperations: number;
  readonly coverage: number;
  readonly hitRate: number | null;
}

export interface Snapshot {
  readonly records: readonly UsageRecord[];
  readonly tokens: TokenCounts;
  readonly totalTokens: number;
  readonly operations: number;
  readonly cache: CacheSummary;
}

export type WindowState = 'ok' | 'alert';

export interface WindowEvaluation {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly ratio: number;
  readonly percent: number;
  readonly threshold: number;
  readonly state: WindowState;
}

export interface WindowStatus extends WindowEvaluation {
  readonly crossedAt: string | null;
}

export interface WindowAlert {
  readonly runId: string;
  readonly at: string;
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly ratio: number;
  readonly percent: number;
  readonly threshold: number;
}

/** Tamaño de ventana por proveedor/modelo. `*` funciona como comodín. */
export interface WindowSpec {
  readonly provider?: string;
  readonly model?: string;
  readonly tokens: number;
}

/** Precios en USD por millón de tokens, inyectados por el llamador. */
export interface PricePerMillion {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface PricedModel {
  readonly provider: string;
  readonly model: string;
  readonly price: PricePerMillion;
}

export interface PriceTable {
  lookup(ref: ModelRef): PricePerMillion | null;
}

export interface AlertSink {
  emit(alert: WindowAlert): void | Promise<void>;
}

export interface SnapshotFilter {
  readonly runId?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly tool?: string;
}

export interface CostRow {
  readonly key: string;
  readonly operations: number;
  readonly tokens: number;
  readonly usd: number;
}

export interface CostBreakdown {
  readonly currency: 'USD';
  readonly usd: number;
  readonly byRun: readonly CostRow[];
  readonly byProvider: readonly CostRow[];
  readonly byModel: readonly CostRow[];
  readonly byTool: readonly CostRow[];
}

export interface GroupSummary {
  readonly key: string;
  readonly operations: number;
  readonly tokens: number;
}

export interface MeterReport {
  readonly schema: 1;
  readonly generatedAt: string;
  readonly window: WindowStatus;
  readonly tokens: TokenCounts;
  readonly totalTokens: number;
  readonly operations: number;
  readonly cache: CacheSummary;
  readonly cost: CostBreakdown | null;
  readonly alerts: readonly WindowAlert[];
  readonly byRun: readonly GroupSummary[];
  readonly byProvider: readonly GroupSummary[];
  readonly byModel: readonly GroupSummary[];
  readonly byTool: readonly GroupSummary[];
}
