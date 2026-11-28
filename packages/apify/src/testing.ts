// Fake en memoria del puerto ApifyClient, exportado como "@chicken-dinner/apify/testing".
// Reproduce el comportamiento documentado sin I/O: los runs avanzan a SUCCEEDED
// después de N lecturas, el dataset pagina por offset/limit y la Store expone
// las señales de uso. Los errores se lanzan como ApifyError, igual que el cliente HTTP.

import { ApifyError } from './errors.ts';
import { iterateDatasetItems } from './pagination.ts';
import { defaultSleep, waitForTerminalRun } from './polling.ts';
import {
  isTerminalStatus,
  usageReportOf,
  usageSignalsOf,
  type AbortRunOptions,
  type ActorRun,
  type ApifyClient,
  type DatasetInfo,
  type DatasetPage,
  type GetRunOptions,
  type IterateItemsOptions,
  type ListItemsOptions,
  type RunUsageReport,
  type StartRunOptions,
  type StoreActor,
  type StoreActorWithSignals,
  type StoreSearchQuery,
  type StoreSearchResult,
  type WaitForRunOptions,
} from './types.ts';
import {
  csvList,
  requireId,
  requireLimit,
  requireNonNegativeInteger,
  requireNonNegativeNumber,
  requireOffset,
  requirePositiveNumber,
  requireWaitForFinish,
  serializeInput,
} from './validation.ts';

export interface ManualClock {
  now(): number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

export interface FakeApifyOptions {
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly pollTicksToFinish?: number;
  readonly store?: readonly StoreActor[];
  readonly datasets?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  readonly name?: string;
}

export interface FakeApify {
  readonly client: ApifyClient;
  readonly clock: ManualClock;
  readonly runs: Map<string, ActorRun>;
  readonly inputs: Map<string, unknown>;
  readonly datasets: Map<string, Record<string, unknown>[]>;
  readonly store: StoreActor[];
  readonly requests: ReadonlyArray<{ readonly method: string; readonly target: string }>;
}

interface RunState {
  run: ActorRun;
  input: unknown;
  polls: number;
  ticksToFinish: number;
}

const FIXED_TIME = '2026-11-27T12:00:00.000Z';

function defaultStoreActors(): StoreActor[] {
  const make = (id: string, name: string, users: number, runs: number, users30Days: number): StoreActor => ({
    id,
    name,
    username: 'apify',
    title: name,
    description: `${name} de prueba`,
    url: `https://apify.com/apify/${name}`,
    categories: ['web-scraping'],
    badge: null,
    isVerified: true,
    stats: {
      totalUsers: users,
      totalRuns: runs,
      totalUsers7Days: Math.floor(users30Days / 4),
      totalUsers30Days: users30Days,
      totalUsers90Days: users30Days * 2,
      actorReviewRating: 4.8,
      actorReviewCount: 120,
    },
    pricingModel: 'PAY_PER_EVENT',
  });
  return [make('actor-1', 'website-content-crawler', 1000, 5000, 300), make('actor-2', 'poco-usado', 10, 20, 2)];
}

export function createFakeApify(options: FakeApifyOptions = {}): FakeApify {
  const clock = options.now === undefined ? createManualClock() : undefined;
  const now = options.now ?? clock!.now;
  const sleep = options.sleep ?? defaultSleep;
  const ticksToFinish = options.pollTicksToFinish ?? 2;
  const states = new Map<string, RunState>();
  const inputs = new Map<string, unknown>();
  const datasets = new Map<string, Record<string, unknown>[]>();
  const store: StoreActor[] = options.store === undefined
    ? defaultStoreActors()
    : options.store.map((actor) => ({ ...actor }));
  const requests: Array<{ method: string; target: string }> = [];
  let counter = 0;

  datasets.set('ds-contract', [1, 2, 3, 4, 5].map((n) => ({ n })));
  for (const [id, items] of Object.entries(options.datasets ?? {})) {
    datasets.set(id, items.map((item) => ({ ...item })));
  }

  function finish(state: RunState): void {
    state.run = {
      ...state.run,
      status: 'SUCCEEDED',
      statusMessage: null,
      finishedAt: new Date(now()).toISOString(),
      usage: { ACTOR_COMPUTE_UNITS: 1 },
      usageUsd: { ACTOR_COMPUTE_UNITS: 0.42 },
      usageTotalUsd: 0.42,
      computeUnits: 1,
    };
  }

  async function startActorImpl(actorId: string, input: unknown, opts: StartRunOptions = {}): Promise<ActorRun> {
    const id = requireId(actorId, 'actorId');
    serializeInput(input === undefined ? {} : input);
    requireWaitForFinish(opts.waitForFinish);
    requirePositiveNumber(opts.timeoutSecs, 'timeoutSecs');
    requirePositiveNumber(opts.memoryMbytes, 'memoryMbytes');
    requireNonNegativeInteger(opts.maxItems, 'maxItems');
    requireNonNegativeNumber(opts.maxTotalChargeUsd, 'maxTotalChargeUsd');
    counter += 1;
    const runId = `run-${counter}`;
    inputs.set(runId, input === undefined ? {} : input);
    const datasetId = `ds-${counter}`;
    datasets.set(datasetId, []);
    states.set(runId, {
      run: {
        id: runId,
        actId: id,
        status: 'RUNNING',
        statusMessage: null,
        startedAt: new Date(now()).toISOString(),
        finishedAt: null,
        defaultDatasetId: datasetId,
        buildId: 'build-1',
        usage: null,
        usageUsd: null,
        usageTotalUsd: null,
        computeUnits: null,
        maxTotalChargeUsd: opts.maxTotalChargeUsd ?? null,
        chargedEventCounts: null,
        consoleUrl: null,
      },
      input: input === undefined ? {} : input,
      polls: 0,
      ticksToFinish,
    });
    requests.push({ method: 'POST', target: `/v2/actors/${id}/runs` });
    return Promise.resolve({ ...states.get(runId)!.run });
  }

  async function getRunImpl(runId: string, opts: GetRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    requireWaitForFinish(opts.waitForFinish);
    const state = states.get(id);
    if (state === undefined) throw new ApifyError('not_found', `corrida no encontrada: ${id}`);
    requests.push({ method: 'GET', target: `/v2/actor-runs/${id}` });
    if (!isTerminalStatus(state.run.status)) {
      state.polls += 1;
      if (state.polls >= state.ticksToFinish) finish(state);
    }
    return Promise.resolve({ ...state.run });
  }

  async function waitForRunImpl(runId: string, opts: WaitForRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    return waitForTerminalRun(id, (currentId) => getRunImpl(currentId), {
      now,
      sleep,
      pollIntervalMs: opts.pollIntervalMs ?? 1000,
      timeoutMs: opts.timeoutMs ?? 120_000,
    }, opts.signal);
  }

  async function abortRunImpl(runId: string, opts: AbortRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    const state = states.get(id);
    if (state === undefined) throw new ApifyError('not_found', `corrida no encontrada: ${id}`);
    requests.push({
      method: 'POST',
      target: `/v2/actor-runs/${id}/abort${opts.gracefully === true ? '?gracefully=1' : ''}`,
    });
    if (!isTerminalStatus(state.run.status)) {
      state.run = {
        ...state.run,
        status: 'ABORTED',
        statusMessage: 'Actor was aborted',
        finishedAt: new Date(now()).toISOString(),
      };
    }
    return Promise.resolve({ ...state.run });
  }

  async function usageOfImpl(runId: string): Promise<RunUsageReport> {
    return usageReportOf(await getRunImpl(runId));
  }

  async function getDatasetImpl(datasetId: string): Promise<DatasetInfo> {
    const id = requireId(datasetId, 'datasetId');
    const items = datasets.get(id);
    if (items === undefined) throw new ApifyError('not_found', `dataset no encontrado: ${id}`);
    requests.push({ method: 'GET', target: `/v2/datasets/${id}` });
    return Promise.resolve({
      id,
      name: null,
      title: null,
      itemCount: items.length,
      cleanItemCount: items.length,
      createdAt: FIXED_TIME,
      modifiedAt: FIXED_TIME,
      actRunId: null,
    });
  }

  function selectFields(item: Record<string, unknown>, fields: readonly string[] | undefined, omit: readonly string[] | undefined): Record<string, unknown> {
    if (fields === undefined && omit === undefined) return { ...item };
    const out: Record<string, unknown> = {};
    if (fields === undefined) Object.assign(out, item);
    else for (const key of fields) if (key in item) out[key] = item[key];
    for (const key of omit ?? []) delete out[key];
    return out;
  }

  async function listDatasetItemsImpl<T>(datasetId: string, opts: ListItemsOptions = {}): Promise<DatasetPage<T>> {
    const id = requireId(datasetId, 'datasetId');
    const offset = requireOffset(opts.offset);
    const limit = requireLimit(opts.limit, 100, 1000);
    const fields = csvList(opts.fields);
    const omit = csvList(opts.omit);
    const items = datasets.get(id);
    if (items === undefined) throw new ApifyError('not_found', `dataset no encontrado: ${id}`);
    requests.push({ method: 'GET', target: `/v2/datasets/${id}/items` });
    let all = opts.desc === true ? [...items].reverse() : [...items];
    const projected = all.map((item) => selectFields(item, fields === undefined ? undefined : fields.split(','), omit === undefined ? undefined : omit.split(',')));
    all = opts.clean === true
      ? projected.filter((item) => Object.keys(item).length > 0)
      : projected;
    const page = all.slice(offset, offset + limit) as unknown as T[];
    return Promise.resolve({ items: page, offset, limit, count: page.length, total: all.length });
  }

  function iterateDatasetItemsImpl<T>(datasetId: string, opts: IterateItemsOptions = {}): AsyncIterable<T> {
    return iterateDatasetItems<T>(listDatasetItemsImpl, datasetId, opts);
  }

  async function searchStoreImpl(query: StoreSearchQuery = {}): Promise<StoreSearchResult> {
    const max = query.search === undefined ? 1000 : 100;
    const limit = requireLimit(query.limit, max, max);
    const offset = requireOffset(query.offset);
    if (query.search !== undefined) requireId(query.search, 'search');
    if (query.category !== undefined) requireId(query.category, 'category');
    if (query.username !== undefined) requireId(query.username, 'username');
    const models = ['FREE', 'PRICE_PER_DATASET_ITEM', 'PAY_PER_EVENT'];
    if (query.pricingModel !== undefined && !models.includes(query.pricingModel)) {
      throw new ApifyError('invalid_option', `pricingModel debe ser uno de ${models.join(', ')}`);
    }
    requests.push({ method: 'GET', target: '/v2/store' });
    const term = query.search?.toLowerCase();
    const matches = store.filter((actor) => {
      if (term !== undefined) {
        const haystack = `${actor.name} ${actor.title} ${actor.username} ${actor.description ?? ''}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      if (query.category !== undefined && !actor.categories.includes(query.category)) return false;
      if (query.username !== undefined && actor.username !== query.username) return false;
      if (query.pricingModel !== undefined && actor.pricingModel !== query.pricingModel) return false;
      return true;
    });
    const items: StoreActorWithSignals[] = matches
      .slice(offset, offset + limit)
      .map((actor) => ({ ...actor, stats: { ...actor.stats }, signals: usageSignalsOf(actor) }));
    return Promise.resolve({ items, total: matches.length, count: items.length, offset, limit });
  }

  return {
    client: {
      name: options.name ?? 'apify-fake',
      startActor: startActorImpl,
      getRun: getRunImpl,
      waitForRun: waitForRunImpl,
      abortRun: abortRunImpl,
      usageOf: usageOfImpl,
      getDataset: getDatasetImpl,
      listDatasetItems: listDatasetItemsImpl,
      iterateDatasetItems: iterateDatasetItemsImpl,
      searchStore: searchStoreImpl,
    },
    clock: clock ?? {
      now,
      advance: () => undefined,
      set: () => undefined,
    },
    get runs(): Map<string, ActorRun> {
      return new Map([...states].map(([id, state]) => [id, state.run]));
    },
    inputs,
    datasets,
    store,
    requests,
  };
}
