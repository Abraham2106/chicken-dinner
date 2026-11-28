// API pública de @chicken-dinner/route-policy. Los fakes viven en
// "@chicken-dinner/route-policy/testing".

export {
  ROUTE_POLICY_ERROR_CODES,
  RoutePolicyError,
  fail,
  isRoutePolicyError,
  type RoutePolicyErrorCode,
  type RoutePolicyErrorOptions,
} from './errors.ts';

export {
  REASON_CODES,
  type AccessPolicyDocument,
  type AttributeValue,
  type CompiledAccessPolicy,
  type CompiledRoutePolicy,
  type CompiledRule,
  type Decision,
  type Effect,
  type MatchedRule,
  type PathPredicate,
  type ReasonCode,
  type RouteDecisionApi,
  type RouteMatch,
  type RoutePolicyDocument,
  type RoutePolicyStore,
  type RouteRequest,
  type RouteRuleDocument,
} from './types.ts';

export {
  compileEndpointPattern,
  compilePathGlob,
  hasAllLabels,
  matchesGlobOneOf,
  matchesOneOf,
} from './match.ts';

export {
  compilePolicy,
  decide,
  evaluate,
  parseRequest,
} from './engine.ts';

export { createDecisionApi } from './api.ts';

export {
  createDecisionHandler,
  createRoutePolicyMiddleware,
  writeDecision,
  writeHttpError,
  type DecisionHandler,
  type HttpRoutePolicyOptions,
  type RoutePolicyMiddleware,
} from './http.ts';
