// API pública de @chicken-dinner/link-payments.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments
// Los fakes y el reloj manual están en "@chicken-dinner/link-payments/testing".

export {
  APPROVAL_WINDOW_MS,
  CARD_LIFETIME_MS,
  CURRENCIES,
  DAILY_LIMIT_CENTS,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_AMOUNT_CENTS,
  MAX_POLLS,
  MIN_CONTEXT_LENGTH,
  REQUEST_ID_PREFIX,
  SUPPORTED_REGIONS,
  THIRTY_DAY_LIMIT_CENTS,
  type Currency,
  type Region,
} from './constants.ts';

export {
  LINK_ERROR_CODES,
  LinkPaymentsError,
  isLinkPaymentsError,
  statusErrorCode,
  type LinkErrorCode,
  type LinkErrorOptions,
} from './errors.ts';

export {
  assertValidAmount,
  assertValidConnectionId,
  assertValidContext,
  assertValidCreateInput,
  assertValidCurrency,
  assertValidMerchant,
  assertValidRequestId,
  assertSupportedRegion,
} from './validation.ts';

export {
  approvalTimeRemainingMs,
  createLinkPayments,
  isApprovalWindowClosed,
  isCardExpired,
} from './client.ts';

export { createSpendLedger, type SpendLedgerOptions } from './limits.ts';
export { cardSummary, writeCardToFile } from './card.ts';
export { createGatewayExecutor, type GatewayExecutorOptions, type GatewayMode } from './gateway-executor.ts';
export {
  SPRITES_GATEWAY_BASE,
  assertNoAuthorization,
  assertStatus,
  fetchTransport,
  gatewayBaseUrl,
  jsonRequestHeaders,
  parseJsonBody,
  spendRequestsUrl,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from './transport.ts';
export { normalizeStatus, parseCard, parseSpendRequest, parseSpendRequestList } from './parse.ts';

export type {
  CreateSpendRequestInput,
  LinkPayments,
  LinkPaymentsOptions,
  RetrieveOptions,
  SingleUseCard,
  SpendLedger,
  SpendMerchant,
  SpendRequest,
  SpendRequestExecutor,
  SpendStatus,
  WaitForApprovalOptions,
} from './types.ts';
