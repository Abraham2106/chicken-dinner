// Parsers estrictos de las respuestas documentadas de Apify. Un campo ausente
// o con tipo inesperado es un error de parseo: NUNCA se rellena con un valor
// cómodo (estado RUNNING, lista vacía, costo 0) porque eso falsificaría la
// realidad de una corrida.
//
// Referencias: https://docs.apify.com/api/v2/actor-run-get
//              https://docs.apify.com/api/v2/dataset-get
//              https://docs.apify.com/api/v2/dataset-items-get
//              https://docs.apify.com/api/v2/store-get

import { ApifyError } from './errors.ts';
import {
  ACTOR_STATUSES,
  usageSignalsOf,
  type ActorRun,
  type ActorStatus,
  type DatasetInfo,
  type StoreActor,
  type StoreActorWithSignals,
  type StoreSearchResult,
  type UsageBreakdown,
} from './types.ts';

function parseFailure(context: string): ApifyError {
  return new ApifyError('parse', `${context}: la respuesta no coincide con el contrato documentado`);
}

export function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw parseFailure(context);
  return value as Record<string, unknown>;
}

export function reqString(obj: Record<string, unknown>, key: string, context: string): string {
  const value = obj[key];
  if (typeof value !== 'string' || value === '') throw parseFailure(`${context}.${key}`);
  return value;
}

export function optString(obj: Record<string, unknown>, key: string, context: string): string | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw parseFailure(`${context}.${key}`);
  return value;
}

export function reqNumber(obj: Record<string, unknown>, key: string, context: string): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw parseFailure(`${context}.${key}`);
  return value;
}

export function optNumber(obj: Record<string, unknown>, key: string, context: string): number | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw parseFailure(`${context}.${key}`);
  return value;
}

function reqBoolean(obj: Record<string, unknown>, key: string, context: string): boolean {
  const value = obj[key];
  if (typeof value !== 'boolean') throw parseFailure(`${context}.${key}`);
  return value;
}

function optRecord(obj: Record<string, unknown>, key: string, context: string): Record<string, unknown> {
  const value = obj[key];
  if (value === undefined || value === null) return {};
  return asRecord(value, `${context}.${key}`);
}

function optBreakdown(obj: Record<string, unknown>, key: string, context: string): UsageBreakdown | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  const record = asRecord(value, `${context}.${key}`);
  const out: Record<string, number> = {};
  for (const [name, count] of Object.entries(record)) {
    if (typeof count !== 'number' || !Number.isFinite(count)) throw parseFailure(`${context}.${key}.${name}`);
    out[name] = count;
  }
  return out;
}

export function parseRun(raw: unknown): ActorRun {
  const run = asRecord(raw, 'run');
  const status = reqString(run, 'status', 'run');
  if (!(ACTOR_STATUSES as readonly string[]).includes(status)) {
    throw new ApifyError('parse', `run.status desconocido: ${status}`);
  }
  const stats = optRecord(run, 'stats', 'run');
  const options = optRecord(run, 'options', 'run');
  return {
    id: reqString(run, 'id', 'run'),
    actId: reqString(run, 'actId', 'run'),
    status: status as ActorStatus,
    statusMessage: optString(run, 'statusMessage', 'run'),
    startedAt: reqString(run, 'startedAt', 'run'),
    finishedAt: optString(run, 'finishedAt', 'run'),
    defaultDatasetId: optString(run, 'defaultDatasetId', 'run'),
    buildId: reqString(run, 'buildId', 'run'),
    usage: optBreakdown(run, 'usage', 'run'),
    usageUsd: optBreakdown(run, 'usageUsd', 'run'),
    usageTotalUsd: optNumber(run, 'usageTotalUsd', 'run'),
    computeUnits: optNumber(stats, 'computeUnits', 'run.stats'),
    maxTotalChargeUsd: optNumber(options, 'maxTotalChargeUsd', 'run.options'),
    chargedEventCounts: optBreakdown(run, 'chargedEventCounts', 'run'),
    consoleUrl: optString(run, 'consoleUrl', 'run'),
  };
}

export function parseDatasetInfo(raw: unknown): DatasetInfo {
  const dataset = asRecord(raw, 'dataset');
  return {
    id: reqString(dataset, 'id', 'dataset'),
    name: optString(dataset, 'name', 'dataset'),
    title: optString(dataset, 'title', 'dataset'),
    itemCount: reqNumber(dataset, 'itemCount', 'dataset'),
    cleanItemCount: reqNumber(dataset, 'cleanItemCount', 'dataset'),
    createdAt: reqString(dataset, 'createdAt', 'dataset'),
    modifiedAt: reqString(dataset, 'modifiedAt', 'dataset'),
    actRunId: optString(dataset, 'actRunId', 'dataset'),
  };
}

// format=json devuelve un array pelado, sin envoltorio { data }.
export function parseDatasetItems(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) throw parseFailure('dataset.items');
  return raw.map((item, index) => asRecord(item, `dataset.items[${index}]`));
}

export function paginationTotal(headers: Readonly<Record<string, string>>): number | null {
  const raw = headers['x-apify-pagination-total'];
  if (raw === undefined) return null;
  const total = Number(raw);
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function parseStoreActor(raw: unknown, index: number): StoreActorWithSignals {
  const context = `store.items[${index}]`;
  const actor = asRecord(raw, context);
  const stats = asRecord(actor['stats'], `${context}.stats`);
  const categoriesRaw = actor['categories'];
  const categories: string[] = [];
  if (categoriesRaw !== undefined && categoriesRaw !== null) {
    if (!Array.isArray(categoriesRaw)) throw parseFailure(`${context}.categories`);
    for (const category of categoriesRaw) {
      if (typeof category !== 'string') throw parseFailure(`${context}.categories`);
      categories.push(category);
    }
  }
  const pricing = optRecord(actor, 'currentPricingInfo', context);
  const parsed: StoreActor = {
    id: reqString(actor, 'id', context),
    name: reqString(actor, 'name', context),
    username: reqString(actor, 'username', context),
    title: reqString(actor, 'title', context),
    description: optString(actor, 'description', context),
    url: optString(actor, 'url', context),
    categories,
    badge: optString(actor, 'badge', context),
    isVerified: reqBoolean(actor, 'isVerified', context),
    stats: {
      totalUsers: reqNumber(stats, 'totalUsers', `${context}.stats`),
      totalRuns: optNumber(stats, 'totalRuns', `${context}.stats`),
      totalUsers7Days: optNumber(stats, 'totalUsers7Days', `${context}.stats`),
      totalUsers30Days: optNumber(stats, 'totalUsers30Days', `${context}.stats`),
      totalUsers90Days: optNumber(stats, 'totalUsers90Days', `${context}.stats`),
      actorReviewRating: optNumber(stats, 'actorReviewRating', `${context}.stats`),
      actorReviewCount: reqNumber(stats, 'actorReviewCount', `${context}.stats`),
    },
    pricingModel: optString(pricing, 'pricingModel', `${context}.currentPricingInfo`),
  };
  return { ...parsed, signals: usageSignalsOf(parsed) };
}

export function parseStoreSearch(raw: unknown): StoreSearchResult {
  const data = asRecord(raw, 'store.data');
  const itemsRaw = data['items'];
  if (!Array.isArray(itemsRaw)) throw parseFailure('store.data.items');
  const context = 'store.data';
  return {
    items: itemsRaw.map((item, index) => parseStoreActor(item, index)),
    total: reqNumber(data, 'total', context),
    count: reqNumber(data, 'count', context),
    offset: reqNumber(data, 'offset', context),
    limit: reqNumber(data, 'limit', context),
  };
}
