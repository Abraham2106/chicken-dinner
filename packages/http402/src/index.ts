// API pública de @chicken-dinner/http402. Los fakes y ayudas de test están en
// "@chicken-dinner/http402/testing".

export { HTTP402_ERROR_CODES, Http402Error, isHttp402Error, asHttp402Error } from './errors.ts';
export type { Http402ErrorCode, Http402ErrorOptions } from './errors.ts';

export type {
  PaymentScheme,
  PaymentRequest,
  PaymentProof,
  ApprovalContext,
  ApprovalFn,
  PayerFn,
  SpendLimit,
  BudgetSnapshot,
  SessionBudget,
  ParsedChallenge,
  ParseOptions,
  PaymentOutcome,
} from './types.ts';

export { SPRITES_GATEWAY_BASE, fetchTransport, getHeader, resolveEndpoint } from './transport.ts';
export type { HttpMethod, HttpRequest, HttpResponse, HttpTransport, RemoteAuth, RemoteEndpoint } from './transport.ts';

export { formatAmount, normalizeCurrency, parseMinorAmount } from './money.ts';

export { X402_REQUIRED_HEADER, X402_SIGNATURE_HEADER, decodeX402Challenge, validateX402Challenge, x402ToRequests } from './x402.ts';
export type { X402Offer, X402Challenge } from './x402.ts';

export {
  MPP_AUTH_HEADER,
  MPP_AUTHORIZATION_HEADER,
  MPP_CREDITS_PATH,
  MPP_AMOUNTS,
  buildMppCreditsRequest,
  decodeMppAuthenticate,
  validateMppChallenge,
  mppToRequests,
} from './mpp.ts';
export type { MppAmount, MppOffer, MppChallenge, MppCreditsRequestOptions } from './mpp.ts';

export { parsePaymentChallenge } from './challenge.ts';
export { createSessionBudget } from './budget.ts';
export { createPaymentClient } from './client.ts';
export type { PaymentClient, PaymentClientOptions } from './client.ts';
