// Cliente HTTP de Apify sobre un HttpTransport inyectable. Sin dependencias de
// runtime: usa fetch y módulos node:*. La URL del gateway de Sprites se compone
// sin cabecera Authorization; en modo token la llave va solo en la cabecera.
//
// Referencias oficiales:
//   https://docs.apify.com/api/v2                  (índice, auth, errores)
//   https://docs.apify.com/api/v2/actors-runs-post (POST /v2/actors/{actorId}/runs)
//   https://docs.apify.com/api/v2/actor-run-get    (GET /v2/actor-runs/{runId}, status, coste)
//   https://docs.apify.com/api/v2/actor-run-abort-post
//   https://docs.apify.com/api/v2/dataset-items-get
//   https://docs.apify.com/api/v2/store-get

import { ApifyError, assertStatus } from './errors.ts';
import { iterateDatasetItems } from './pagination.ts';
import { asRecord, paginationTotal, parseDatasetInfo, parseDatasetItems, parseRun, parseStoreSearch } from './parsing.ts';
import { defaultSleep, waitForTerminalRun } from './polling.ts';
import { apiUrl, fetchTransport, resolveEndpoint, type HttpResponse, type QueryValue } from './transport.ts';
import {
  usageReportOf,
  type ActorRun,
  type ApifyClient,
  type ApifyClientOptions,
  type DatasetInfo,
  type DatasetPage,
  type GetRunOptions,
  type IterateItemsOptions,
  type ListItemsOptions,
  type RunUsageReport,
  type StartRunOptions,
  type AbortRunOptions,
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

const DATASET_ITEMS_MAX_LIMIT = 1000;
const STORE_MAX_LIMIT = 1000;
const STORE_SEARCH_MAX_LIMIT = 100;
const PRICING_MODELS = ['FREE', 'PRICE_PER_DATASET_ITEM', 'PAY_PER_EVENT'] as const;

export function createApifyClient(options: ApifyClientOptions): ApifyClient {
  const endpoint = resolveEndpoint(options.auth);
  const transport = options.transport ?? fetchTransport();
  const clock = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.defaultPollIntervalMs ?? 1000;
  const runTimeoutMs = options.defaultRunTimeoutMs ?? 120_000;
  const pageSize = options.defaultDatasetPageSize ?? 100;

  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 0) {
    throw new ApifyError('invalid_option', 'defaultPollIntervalMs debe ser >= 0');
  }
  if (!Number.isFinite(runTimeoutMs) || runTimeoutMs < 0) {
    throw new ApifyError('invalid_option', 'defaultRunTimeoutMs debe ser >= 0');
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > DATASET_ITEMS_MAX_LIMIT) {
    throw new ApifyError('invalid_option', `defaultDatasetPageSize debe estar entre 1 y ${DATASET_ITEMS_MAX_LIMIT}`);
  }

  async function request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    query: Readonly<Record<string, QueryValue>> = {},
    body?: unknown,
  ): Promise<HttpResponse> {
    const headers: Record<string, string> = { ...endpoint.headers };
    let serialized: string | undefined;
    if (body !== undefined) {
      serialized = serializeInput(body);
      headers['content-type'] = 'application/json';
    }
    const response = await transport({ method, url: apiUrl(endpoint, path, query), headers, body: serialized });
    assertStatus(response.status, response.body, `${method} ${path}`);
    return response;
  }

  function parseBody(response: HttpResponse, context: string): unknown {
    try {
      return JSON.parse(response.body) as unknown;
    } catch (cause) {
      throw new ApifyError('parse', `${context}: JSON inválido`, { cause });
    }
  }

  function parseData(response: HttpResponse, context: string): unknown {
    const payload = asRecord(parseBody(response, context), context);
    return payload['data'];
  }

  async function startActorImpl(
    actorId: string,
    input: unknown,
    options: StartRunOptions = {},
  ): Promise<ActorRun> {
    const id = requireId(actorId, 'actorId');
    const response = await request(
      'POST',
      // La API usa "usuario~actor" en la ruta; un "/" codificado como %2F da 403
      // en el gateway de Sprites (comprobado el 29 nov 2026).
      `/v2/actors/${encodeURIComponent(id.replace('/', '~'))}/runs`,
      {
        waitForFinish: requireWaitForFinish(options.waitForFinish),
        timeout: requirePositiveNumber(options.timeoutSecs, 'timeoutSecs'),
        memory: requirePositiveNumber(options.memoryMbytes, 'memoryMbytes'),
        maxItems: requireNonNegativeInteger(options.maxItems, 'maxItems'),
        maxTotalChargeUsd: requireNonNegativeNumber(options.maxTotalChargeUsd, 'maxTotalChargeUsd'),
        build: options.build === undefined ? undefined : requireId(options.build, 'build'),
      },
      input === undefined ? {} : input,
    );
    return parseRun(parseData(response, 'startActor'));
  }

  async function getRunImpl(runId: string, options: GetRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    const response = await request(
      'GET',
      `/v2/actor-runs/${encodeURIComponent(id)}`,
      { waitForFinish: requireWaitForFinish(options.waitForFinish) },
    );
    return parseRun(parseData(response, 'getRun'));
  }

  async function waitForRunImpl(runId: string, options: WaitForRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    return waitForTerminalRun(
      id,
      (currentId) => getRunImpl(currentId),
      {
        now: clock,
        sleep,
        pollIntervalMs: options.pollIntervalMs ?? pollIntervalMs,
        timeoutMs: options.timeoutMs ?? runTimeoutMs,
      },
      options.signal,
    );
  }

  async function abortRunImpl(runId: string, options: AbortRunOptions = {}): Promise<ActorRun> {
    const id = requireId(runId, 'runId');
    const response = await request(
      'POST',
      `/v2/actor-runs/${encodeURIComponent(id)}/abort`,
      { gracefully: options.gracefully === true ? 1 : undefined },
    );
    return parseRun(parseData(response, 'abortRun'));
  }

  async function usageOfImpl(runId: string): Promise<RunUsageReport> {
    return usageReportOf(await getRunImpl(runId));
  }

  async function getDatasetImpl(datasetId: string): Promise<DatasetInfo> {
    const id = requireId(datasetId, 'datasetId');
    const response = await request('GET', `/v2/datasets/${encodeURIComponent(id)}`);
    return parseDatasetInfo(parseData(response, 'getDataset'));
  }

  async function listDatasetItemsImpl<T>(
    datasetId: string,
    options: ListItemsOptions = {},
  ): Promise<DatasetPage<T>> {
    const id = requireId(datasetId, 'datasetId');
    const offset = requireOffset(options.offset);
    const limit = requireLimit(options.limit, pageSize, DATASET_ITEMS_MAX_LIMIT);
    const response = await request('GET', `/v2/datasets/${encodeURIComponent(id)}/items`, {
      offset,
      limit,
      clean: options.clean === undefined ? undefined : options.clean ? 1 : 0,
      desc: options.desc === undefined ? undefined : options.desc ? 1 : 0,
      fields: csvList(options.fields),
      omit: csvList(options.omit),
    });
    const items = parseDatasetItems(parseBody(response, 'listDatasetItems')) as unknown as T[];
    return { items, offset, limit, count: items.length, total: paginationTotal(response.headers) };
  }

  function iterateDatasetItemsImpl<T>(
    datasetId: string,
    options: IterateItemsOptions = {},
  ): AsyncIterable<T> {
    return iterateDatasetItems<T>(listDatasetItemsImpl, datasetId, options, pageSize);
  }

  async function searchStoreImpl(query: StoreSearchQuery = {}): Promise<StoreSearchResult> {
    const searching = query.search !== undefined;
    const max = searching ? STORE_SEARCH_MAX_LIMIT : STORE_MAX_LIMIT;
    const limit = requireLimit(query.limit, max, max);
    const offset = requireOffset(query.offset);
    if (query.search !== undefined) requireId(query.search, 'search');
    if (query.category !== undefined) requireId(query.category, 'category');
    if (query.username !== undefined) requireId(query.username, 'username');
    if (query.pricingModel !== undefined && !(PRICING_MODELS as readonly string[]).includes(query.pricingModel)) {
      throw new ApifyError('invalid_option', `pricingModel debe ser uno de ${PRICING_MODELS.join(', ')}`);
    }
    // sortBy está deprecado e ignorado por la API: no se envía.
    const response = await request('GET', '/v2/store', {
      search: query.search,
      category: query.category,
      username: query.username,
      pricingModel: query.pricingModel,
      limit,
      offset,
    });
    return parseStoreSearch(parseData(response, 'searchStore'));
  }

  return {
    name: options.name ?? 'apify-http',
    startActor: startActorImpl,
    getRun: getRunImpl,
    waitForRun: waitForRunImpl,
    abortRun: abortRunImpl,
    usageOf: usageOfImpl,
    getDataset: getDatasetImpl,
    listDatasetItems: listDatasetItemsImpl,
    iterateDatasetItems: iterateDatasetItemsImpl,
    searchStore: searchStoreImpl,
  };
}
