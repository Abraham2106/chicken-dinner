import { applyRule, BondStore, decidePayment, describeChange, spendCap, type AgentRef, type BondEvent, type RuleParams, type SpendCap } from '../../standing-core/src/index.ts';
import type { JournalPort, PaymentsPort } from '../../standing-ports/src/index.ts';

export interface WalletParams extends RuleParams { cap: SpendCap }
export interface WalletConfig { payerAgent: AgentRef; params: WalletParams; payments: PaymentsPort; store: BondStore; journal: JournalPort; snapshot?: WalletSnapshot }
export interface WalletLearning { id: string; at: string; counterparty: AgentRef; adopted: 0 | 1; outcome: number; failed: 0 | 1; origin: BondEvent['origin']; cause: string }
export interface ApprovedPurchase { counterparty: AgentRef; interactionId: string; amountUsd: number; approvalRef: string }
export interface WalletSnapshot { approvedPurchases: readonly ApprovedPurchase[] }
export function createWallet(config: WalletConfig) {
  const { payerAgent, params, payments, store, journal } = config;
  const purchased = new Map((config.snapshot?.approvedPurchases ?? []).map((purchase) => [purchase.counterparty.agentId, { ...purchase, counterparty: { ...purchase.counterparty } }]));
  return {
    snapshot(): WalletSnapshot { return { approvedPurchases: [...purchased.values()].map((purchase) => ({ ...purchase, counterparty: { ...purchase.counterparty } })) }; },
    async pay(input: { counterparty: AgentRef; amountUsd: number; interactionId: string; description: string; invitationCapUsd?: number }) {
      const state = store.get(payerAgent.agentId, input.counterparty.agentId);
      const isFirstPurchase = !purchased.has(input.counterparty.agentId);
      const W = state?.W ?? 0;
      const decision = decidePayment({ amount: input.amountUsd, W, isFirstPurchase, cap: params.cap });
      const overInvitationCap = input.invitationCapUsd !== undefined && input.amountUsd > input.invitationCapUsd;
      if (overInvitationCap) return { decision: 'rejected' as const, reason: `supera el tope de invitación USD ${input.invitationCapUsd}`, ref: `rejected:${input.interactionId}`, origin: 'simulated' as const };
      if (decision.decision === 'auto') return { decision: 'recorded' as const, ...(await payments.recordAutoPayment({ counterparty: input.counterparty.agentId, amountUsd: input.amountUsd, reason: `dentro del tope aprendido y de invitación; interactionId=${input.interactionId}` })) };
      const reason = decision.reason;
      const approval = await payments.requestApproval({ counterparty: input.counterparty.agentId, amountUsd: input.amountUsd, description: `${input.description} (${reason}; interactionId=${input.interactionId})` });
      if (approval.status === 'approved') purchased.set(input.counterparty.agentId, { counterparty: { ...input.counterparty }, interactionId: input.interactionId, amountUsd: input.amountUsd, approvalRef: approval.ref });
      return { decision: 'approval' as const, reason, ...approval };
    },
    async learn(input: WalletLearning): Promise<BondEvent> {
      const from = { ...payerAgent }, to = { ...input.counterparty };
      const before = store.get(from.agentId, to.agentId);
      const event: BondEvent = { id: input.id, at: input.at, from, to, fromOwner: from.ownerId, toOwner: to.ownerId, origin: input.origin, cause: input.cause, kind: 'interaction', adopted: input.adopted, outcome: input.outcome, failed: input.failed };
      const after = store.append(event);
      const terms = applyRule(before?.W ?? 0, event, params).terms;
      await journal.append({ at: input.at, text: describeChange(before ?? { key: after.key, from, to, W: 0, owner: to.ownerId, lastEventAt: input.at, events: [], pruned: false }, after, event, terms), origin: event.origin, cause: event.cause, bond: after.key });
      const beforeCap = spendCap(before?.W ?? 0, params.cap);
      const afterCap = spendCap(after.W, params.cap);
      if (Math.abs(beforeCap - afterCap) > 1e-9) await journal.append({ at: input.at, text: describeChange(before ?? { key: after.key, from, to, W: 0, owner: to.ownerId, lastEventAt: input.at, events: [], pruned: false }, after, event, terms, undefined, { before: beforeCap, after: afterCap, currency: params.cap.currency }), origin: event.origin, cause: event.cause, bond: after.key });
      return event;
    },
  };
}
