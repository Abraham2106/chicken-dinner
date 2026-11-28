// Puerto del cliente de Apify y tipos del dominio. Solo tipos, constantes y
// funciones puras; sin I/O. Los adapters (HTTP real, fake de testing) cumplen
// la interfaz ApifyClient.
//
// Nombres de campos tomados de la documentación oficial:
//   https://docs.apify.com/api/v2/actor-run-get      (runs, status, usageTotalUsd)
//   https://docs.apify.com/api/v2/dataset-items-get  (offset/limit, X-Apify-Pagination-*)
//   https://docs.apify.com/api/v2/store-get          (stats.totalUsers, totalRuns, ...)

import type { ApifyAuth, HttpTransport } from './transport.ts';

// El enum documentado usa guiones, no guiones bajos.
// Referencia: https://docs.apify.com/api/v2/actor-run-get (ActorJobStatus)
export const ACTOR_STATUSES = [
  'READY',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'TIMING-OUT',
  'TIMED-OUT',
  'ABORTING',
  'ABORTED',
] as const;
export type ActorStatus = (typeof ACTOR_STATUSES)[number];

export const TERMINAL_STATUSES: readonly ActorStatus[] = ['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED'];

export function isTerminalStatus(status: ActorStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function isFailureStatus(status: ActorStatus): boolean {
  return status === 'FAILED' || status === 'TIMED-OUT' || status === 'ABORTED';
}

// Mapa de contadores de uso: las claves exactas las define Apify, p. ej.
// ACTOR_COMPUTE_UNITS, DATASET_WRITES, PROXY_SERPS.
export type UsageBreakdown = Readonly<Record<string, number>>;

export interface ActorRun {
  readonly id: string;
  readonly actId: string;
  readonly status: ActorStatus;
  readonly statusMessage: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly defaultDatasetId: string | null;
  readonly buildId: string;
  readonly usage: UsageBreakdown | null;
  readonly usageUsd: UsageBreakdown | null;
  // "Total cost in USD for this run. Represents what you actually pay."
  readonly usageTotalUsd: number | null;
  readonly computeUnits: number | null;
  readonly maxTotalChargeUsd: number | null;
  readonly chargedEventCounts: UsageBreakdown | null;
  readonly consoleUrl: string | null;
}

// Vista explícita de costo y uso reportado. Un campo ausente sigue siendo null:
// nunca se rellena con 0 para fingir que la API respondió un consumo.
export interface RunUsageReport {
  readonly runId: string;
  readonly status: ActorStatus;
  readonly usageTotalUsd: number | null;
  readonly computeUnits: number | null;
  readonly usage: UsageBreakdown | null;
  readonly usageUsd: UsageBreakdown | null;
  readonly chargedEventCounts: UsageBreakdown | null;
}

export function usageReportOf(run: ActorRun): RunUsageReport {
  return {
    runId: run.id,
    status: run.status,
    usageTotalUsd: run.usageTotalUsd,
    computeUnits: run.computeUnits,
    usage: run.usage,
    usageUsd: run.usageUsd,
    chargedEventCounts: run.chargedEventCounts,
  };
}

export interface StartRunOptions {
  // Segundos (0..60), parámetro waitForFinish de la API.
  readonly waitForFinish?: number;
  readonly timeoutSecs?: number;
  readonly memoryMbytes?: number;
  readonly maxItems?: number;
  readonly maxTotalChargeUsd?: number;
  readonly build?: string;
}

export interface GetRunOptions {
  readonly waitForFinish?: number;
}

export interface AbortRunOptions {
  // El parámetro gracefully de la API envía eventos de persistencia antes de parar.
  readonly gracefully?: boolean;
}

export interface WaitForRunOptions {
  readonly pollIntervalMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface DatasetInfo {
  readonly id: string;
  readonly name: string | null;
  readonly title: string | null;
  readonly itemCount: number;
  readonly cleanItemCount: number;
  readonly createdAt: string;
  readonly modifiedAt: string;
  readonly actRunId: string | null;
}

export interface ListItemsOptions {
  readonly offset?: number;
  readonly limit?: number;
  readonly clean?: boolean;
  readonly desc?: boolean;
  readonly fields?: readonly string[];
  readonly omit?: readonly string[];
}

export interface DatasetPage<T> {
  readonly items: readonly T[];
  readonly offset: number;
  readonly limit: number;
  readonly count: number;
  // Cabecera X-Apify-Pagination-Total; null si la API no la envió (no es 0).
  readonly total: number | null;
}

export interface IterateItemsOptions extends Omit<ListItemsOptions, 'offset'> {
  readonly startOffset?: number;
  readonly pageSize?: number;
  readonly maxItems?: number;
  // Guardia anti-bucle si un servidor devuelve páginas llenas indefinidamente.
  readonly maxPages?: number;
}

export interface StoreStats {
  // totalUsers y actorReviewCount son requeridos en el schema de la API; el
  // resto está documentado pero puede faltar. null significa "no reportado".
  readonly totalUsers: number;
  readonly totalRuns: number | null;
  readonly totalUsers7Days: number | null;
  readonly totalUsers30Days: number | null;
  readonly totalUsers90Days: number | null;
  readonly actorReviewRating: number | null;
  readonly actorReviewCount: number;
}

export interface StoreActor {
  readonly id: string;
  readonly name: string;
  readonly username: string;
  readonly title: string;
  readonly description: string | null;
  readonly url: string | null;
  readonly categories: readonly string[];
  readonly badge: string | null;
  readonly isVerified: boolean;
  readonly stats: StoreStats;
  readonly pricingModel: string | null;
}

// Señales de uso normalizadas para decidir con criterio. Los nombres de la API
// son totalUsers/totalRuns/...; aquí se renombran de forma explícita.
export interface UsageSignals {
  readonly users: number;
  readonly runs: number | null;
  readonly users30Days: number | null;
  readonly rating: number | null;
  readonly reviews: number;
}

export function usageSignalsOf(actor: StoreActor): UsageSignals {
  return {
    users: actor.stats.totalUsers,
    runs: actor.stats.totalRuns,
    users30Days: actor.stats.totalUsers30Days,
    rating: actor.stats.actorReviewRating,
    reviews: actor.stats.actorReviewCount,
  };
}

export interface StoreActorWithSignals extends StoreActor {
  readonly signals: UsageSignals;
}

export type StorePricingModel = 'FREE' | 'PRICE_PER_DATASET_ITEM' | 'PAY_PER_EVENT';

export interface StoreSearchQuery {
  readonly search?: string;
  readonly category?: string;
  readonly username?: string;
  readonly pricingModel?: StorePricingModel;
  // Con search, la API limita el resultado a una sola página de hasta 100 ítems.
  readonly limit?: number;
  readonly offset?: number;
}

export interface StoreSearchResult {
  readonly items: readonly StoreActorWithSignals[];
  readonly total: number;
  readonly count: number;
  readonly offset: number;
  readonly limit: number;
}

// El criterio se registra tal cual en ActorSelection: no se ignoran claves
// desconocidas ni se reescriben umbrales.
export interface SelectionCriterion {
  readonly minTotalRuns?: number;
  readonly minTotalUsers?: number;
  readonly minUsers30Days?: number;
  readonly minRating?: number;
  readonly minReviewCount?: number;
  readonly requirePricingModel?: StorePricingModel;
  readonly requireVerified?: boolean;
  // Máximo de candidatos evaluados, no un umbral de calidad.
  readonly maxResults?: number;
}

export interface RejectedActor {
  readonly id: string;
  readonly name: string;
  readonly reasons: readonly string[];
}

export interface ActorSelection {
  readonly criterion: SelectionCriterion;
  readonly evaluatedAt: string;
  readonly considered: number;
  readonly chosen: { readonly actor: StoreActorWithSignals; readonly reasons: readonly string[] } | null;
  readonly rejected: readonly RejectedActor[];
}

export interface ApifyClientOptions {
  readonly auth: ApifyAuth;
  readonly transport?: HttpTransport;
  readonly name?: string;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly defaultPollIntervalMs?: number;
  readonly defaultRunTimeoutMs?: number;
  readonly defaultDatasetPageSize?: number;
}

// Puerto único. Tanto el cliente HTTP como el fake de testing lo implementan.
export interface ApifyClient {
  readonly name: string;
  startActor(actorId: string, input: unknown, options?: StartRunOptions): Promise<ActorRun>;
  getRun(runId: string, options?: GetRunOptions): Promise<ActorRun>;
  waitForRun(runId: string, options?: WaitForRunOptions): Promise<ActorRun>;
  abortRun(runId: string, options?: AbortRunOptions): Promise<ActorRun>;
  usageOf(runId: string): Promise<RunUsageReport>;
  getDataset(datasetId: string): Promise<DatasetInfo>;
  listDatasetItems<T = Record<string, unknown>>(datasetId: string, options?: ListItemsOptions): Promise<DatasetPage<T>>;
  iterateDatasetItems<T = Record<string, unknown>>(datasetId: string, options?: IterateItemsOptions): AsyncIterable<T>;
  searchStore(query?: StoreSearchQuery): Promise<StoreSearchResult>;
}
