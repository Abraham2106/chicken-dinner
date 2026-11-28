// API pública de @chicken-dinner/jev. Fakes y servidor node:http están en
// "@chicken-dinner/jev/testing".

export {
  JEV_ERROR_CODES,
  JevError,
  isJevError,
  type JevErrorCode,
  type JevErrorOptions,
} from './errors.ts';

export {
  LIMITS,
  LONG_CONTEXT_LIMITS,
  assertFiniteJson,
  estimateTokens,
  validateRequestSize,
  type SizeReport,
  type TokenEstimator,
  type TokenLimits,
} from './limits.ts';

export {
  JEV_ENDPOINTS,
  SPRITES_GATEWAY_BASE,
  assertStatus,
  authHeaders,
  endpointUrl,
  fetchTransport,
  parseJson,
  requestJson,
  resolveEndpoint,
  safeHost,
  type EndpointKind,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type JevAuth,
  type JsonRequestOptions,
  type KnownProvider,
} from './transport.ts';

export { createJevClient, type JevClientOptions } from './client.ts';
export { parseSystemOneResponse, type InvalidSink, type ParseOptions } from './answers.ts';
export { createGeminiDecisionsClient, type GeminiClientOptions } from './adapters/gemini.ts';

export type {
  Answer,
  ChoiceAnswer,
  ChoiceQuestion,
  Content,
  EndpointInfo,
  InvalidAnswer,
  InvalidReason,
  JevClient,
  JevDiagnostic,
  JsonObject,
  JsonValue,
  ModelInfo,
  NoulAnswer,
  NoulQuestion,
  Questions,
  ScoreAnswer,
  ScoreQuestion,
  State,
  SystemOneRequest,
  SystemOneResponse,
  UnknownAnswer,
  Usage,
} from './types.ts';
