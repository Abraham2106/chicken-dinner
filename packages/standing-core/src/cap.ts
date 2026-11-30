import type { SpendCap } from './types.ts';
function validCap(cap: SpendCap): void { if (![cap.floor, cap.ceiling, cap.exponent].every(Number.isFinite) || cap.floor < 0 || cap.ceiling < cap.floor || cap.exponent <= 0 || !cap.currency) throw new RangeError('Invalid spending limit parameters'); }
export function spendCap(W: number, cap: SpendCap): number { validCap(cap); if (!Number.isFinite(W) || W < 0 || W > 1) throw new RangeError('W must be in [0, 1]'); return cap.floor + (cap.ceiling - cap.floor) * W ** cap.exponent; }
export interface PaymentRequest { amount: number; W: number; isFirstPurchase: boolean; cap: SpendCap }
export interface PaymentDecision { decision: 'auto' | 'needs-human'; reason: 'first-purchase' | 'above-ceiling' | 'within-cap' | 'above-cap' }
export function decidePayment(request: PaymentRequest): PaymentDecision { if (!Number.isFinite(request.amount) || request.amount < 0) throw new RangeError('amount must be finite and nonnegative'); const allowed = spendCap(request.W, request.cap); if (request.isFirstPurchase) return { decision: 'needs-human', reason: 'first-purchase' }; if (request.amount > request.cap.ceiling) return { decision: 'needs-human', reason: 'above-ceiling' }; if (request.amount <= allowed) return { decision: 'auto', reason: 'within-cap' }; return { decision: 'needs-human', reason: 'above-cap' }; }

