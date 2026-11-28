// API pública de @chicken-dinner/sprites-gateway. Los fakes, el reloj manual y
// el servidor falso están en "@chicken-dinner/sprites-gateway/testing".

export {
  GATEWAY_ERROR_CODES,
  GatewayError,
  classifyStatus,
  isGatewayError,
  isRetryableCode,
  isRetryableStatus,
  type GatewayErrorCode,
  type GatewayErrorOptions,
} from './errors.ts';

export {
  byteLength,
  fetchTransport,
  headerValue,
  isAbortError,
  normalizeHeaders,
  requestIdFrom,
  retryAfterMs,
  safeHost,
  type HttpMethod,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from './http.ts';

export {
  DEFAULT_RETRY_POLICY,
  backoffDelay,
  defaultRetryEnv,
  mergeRetryPolicy,
  sleep,
  type RetryEnv,
  type RetryPolicy,
  type SleepFn,
} from './retry.ts';

export {
  UsageLedger,
  summarizeUsage,
  type UsageBucket,
  type UsageInput,
  type UsageRecord,
  type UsageSummary,
} from './usage.ts';

export {
  DEFAULT_TIMEOUT_MS,
  DirectTransport,
  GatewayTransport,
  SPRITES_GATEWAY_BASE,
  SPRITES_GATEWAY_LIST_URL,
  directEndpoint,
  executeRequest,
  gatewayEndpoint,
  gatewayListEndpoint,
  jsonResult,
  normalizeRoute,
  type CallOptions,
  type CallResult,
  type ClientOptions,
  type DirectTransportOptions,
  type Endpoint,
  type TransportMode,
} from './transport.ts';

export {
  findConnector,
  listConnectors,
  parseGatewayList,
  permissionFor,
  type AvailableProvider,
  type ConnectedConnector,
  type GatewayList,
  type ListConnectorsOptions,
  type PermissionRequest,
  type ScopeRequest,
} from './connectors.ts';
