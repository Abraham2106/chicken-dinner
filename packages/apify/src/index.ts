// API pública de @chicken-dinner/apify. Sin dependencias de runtime.
// El fake en memoria y el reloj manual están en "@chicken-dinner/apify/testing".
// Documentación oficial: https://docs.apify.com/api/v2

export {
  APIFY_ERROR_CODES,
  ApifyError,
  apiErrorDetail,
  assertStatus,
  errorCodeForStatus,
  isApifyError,
  type ApifyErrorCode,
  type ApifyErrorOptions,
} from './errors.ts';

export {
  APIFY_API_BASE,
  SPRITES_GATEWAY_BASE,
  apiUrl,
  fetchTransport,
  resolveEndpoint,
  type ApifyAuth,
  type ApifyEndpoint,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type QueryValue,
} from './transport.ts';

export {
  ACTOR_STATUSES,
  TERMINAL_STATUSES,
  isFailureStatus,
  isTerminalStatus,
  usageReportOf,
  usageSignalsOf,
  type AbortRunOptions,
  type ActorRun,
  type ActorSelection,
  type ActorStatus,
  type ApifyClient,
  type ApifyClientOptions,
  type DatasetInfo,
  type DatasetPage,
  type GetRunOptions,
  type IterateItemsOptions,
  type ListItemsOptions,
  type RejectedActor,
  type RunUsageReport,
  type SelectionCriterion,
  type StartRunOptions,
  type StoreActor,
  type StoreActorWithSignals,
  type StorePricingModel,
  type StoreSearchQuery,
  type StoreSearchResult,
  type StoreStats,
  type UsageBreakdown,
  type UsageSignals,
  type WaitForRunOptions,
} from './types.ts';

export { createApifyClient } from './client.ts';
export { iterateDatasetItems } from './pagination.ts';
export { defaultSleep, validatePollDeps, waitForTerminalRun, type PollDeps } from './polling.ts';
export {
  asRecord,
  optNumber,
  optString,
  paginationTotal,
  parseDatasetInfo,
  parseDatasetItems,
  parseRun,
  parseStoreSearch,
  reqNumber,
  reqString,
} from './parsing.ts';
export { chooseStoreActor } from './selection.ts';
export {
  CRAWLER_DEPTH_DEFAULT,
  CRAWLER_DEPTH_MAX,
  CRAWLER_PAGE_CAP_DEFAULT,
  CRAWLER_PAGE_CAP_MAX,
  WEBSITE_CONTENT_CRAWLER_ACTOR,
  websiteContentCrawlerInput,
  type CrawlerType,
  type WebsiteContentCrawlerInput,
  type WebsiteContentCrawlerOptions,
} from './presets.ts';
export {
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
