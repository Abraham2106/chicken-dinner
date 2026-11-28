// API pública de @chicken-dinner/ollama-cloud.
// Fakes y reloj manual en "@chicken-dinner/ollama-cloud/testing".

export {
  OLLAMA_ERROR_CODES,
  OllamaError,
  apiErrorMessage,
  errorCodeForStatus,
  errorFromResponse,
  isOllamaError,
  isRecord,
  type JsonRecord,
  type OllamaErrorCode,
  type OllamaErrorOptions,
} from './errors.ts';

export type {
  ChatEvent,
  ChatMessage,
  ChatRequest,
  ChatResult,
  ChatRole,
  GenerateEvent,
  GenerateRequest,
  GenerateResult,
  ModelOptions,
  ModelSummary,
  OpenAiChatRequest,
  OpenAiChatResult,
  OpenAiStreamEvent,
  SliceReason,
  ThinkValue,
  TimeSlice,
  TimedEvent,
  ToolCall,
  ToolDefinition,
  Usage,
} from './types.ts';

export {
  SPRITES_GATEWAY_BASE,
  OLLAMA_CLOUD_BASE,
  fetchTransport,
  readAllText,
  resolveEndpoint,
  safeBody,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type OllamaAuth,
  type RemoteEndpoint,
} from './transport.ts';

export {
  NdjsonDecoder,
  SseDecoder,
  TimeSlicer,
  assertStreamDone,
  groupByTime,
  isDoneRecord,
  parseJsonLine,
} from './ndjson.ts';

export {
  EMPTY_USAGE,
  cacheHitRatio,
  durationMs,
  generatedTokensPerSecond,
  normalizeNativeUsage,
  normalizeOpenAiUsage,
} from './usage.ts';

export {
  OllamaCloudClient,
  createClient,
  systemClock,
  type Clock,
  type OllamaClientOptions,
} from './client.ts';

export {
  appendTurn,
  assertSamePrefix,
  createStablePrefix,
  prefixId,
  truncateWithNotice,
  type StablePrefix,
} from './prefix.ts';

export {
  createTaskRouter,
  type ChatExecutor,
  type RouteDecision,
  type RoutedChatResult,
  type TaskRoute,
  type TaskRouter,
  type TaskRouterOptions,
} from './router.ts';
