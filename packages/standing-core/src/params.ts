import type { RuleParams, SpendCap, Tier } from './types.ts';
export const DEFAULT_PARAMS: Readonly<RuleParams & { pruneThreshold: number; exploreRate: number; tiers: readonly Tier[]; cap: Readonly<SpendCap> }> = Object.freeze({
  eta0: 0.05, etaPlus: 0.15, etaMinus: 0.6, lambda: 0.01, pruneThreshold: 0.02, exploreRate: 0.1,
  tiers: Object.freeze([Object.freeze({ name: 'new', minW: 0, tools: 'read-only' }), Object.freeze({ name: 'known', minW: 0.35, tools: 'direct' })]),
  cap: Object.freeze({ floor: 1, ceiling: 20, exponent: 2, currency: 'USD' }),
});
