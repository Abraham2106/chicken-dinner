import { applyRule, BondStore, decidePayment, describeChange, spendCap, type AgentRef, type BondEvent, type RuleParams, type SpendCap } from '../../standing-core/src/index.ts';
import type { JournalPort, PaymentsPort } from '../../standing-ports/src/index.ts';

export interface WalletParams extends RuleParams { cap: SpendCap }
export interface WalletConfig { payerAgent: AgentRef; params: WalletParams; payments: PaymentsPort; store: BondStore; journal: JournalPort; snapshot?: WalletSnapshot; clock?: () => Date }
export interface WalletLearning { id: string; at: string; counterparty: AgentRef; adopted: 0 | 1; outcome: number; failed: 0 | 1; origin: BondEvent['origin']; cause: string }
export interface ApprovedPurchase { counterparty: AgentRef; interactionId: string; amountUsd: number; approvalRef: string }
export interface WalletSnapshot { approvedPurchases: readonly ApprovedPurchase[]; approvalRequired?: readonly AgentRef[] }
const relationKey = (agent: AgentRef) => `${JSON.stringify(agent.ownerId)}:${JSON.stringify(agent.agentId)}`;
export function createWallet(config: WalletConfig) {
  const { payerAgent, params, payments, store, journal } = config;
  const purchased = new Map((config.snapshot?.approvedPurchases ?? []).map((purchase) => [relationKey(purchase.counterparty), { ...purchase, counterparty: { ...purchase.counterparty } }]));
  const approvalRequired = new Map((config.snapshot?.approvalRequired ?? []).map((agent) => [relationKey(agent), { ...agent }]));
  return {
    requireApprovalNext(counterparty: AgentRef): void { approvalRequired.set(relationKey(counterparty), { ...counterparty }); },
    snapshot(): WalletSnapshot { return { approvedPurchases: [...purchased.values()].map((purchase) => ({ ...purchase, counterparty: { ...purchase.counterparty } })), approvalRequired: [...approvalRequired.values()].map((agent) => ({ ...agent })) }; },
    async pay(input: { counterparty: AgentRef; amountUsd: number; interactionId: string; description: string; invitationCapUsd?: number }) {
      const state = store.get(payerAgent, input.counterparty);
      const key = relationKey(input.counterparty);
      const isFirstPurchase = !purchased.has(key);
      const forcedByContinuity = approvalRequired.has(key);
      const decision = decidePayment({ amount: input.amountUsd, W: state?.W ?? 0, isFirstPurchase, cap: params.cap });
      const overInvitationCap = input.invitationCapUsd !== undefined && input.amountUsd > input.invitationCapUsd;
      if (overInvitationCap) return { decision: 'rejected' as const, reason: `supera el tope de invitación USD ${input.invitationCapUsd}`, ref: `rejected:${input.interactionId}`, origin: 'simulated' as const };
      if (decision.decision === 'auto' && !forcedByContinuity) {
        const automatic = await payments.recordAutoPayment({ counterparty: `${input.counterparty.ownerId}/${input.counterparty.agentId}`, amountUsd: input.amountUsd, reason: `dentro del tope aprendido y de invitación; interactionId=${input.interactionId}` });
        const at = (config.clock?.() ?? new Date()).toISOString();
        await journal.append({ at, text: `Pago automático registrado: USD ${input.amountUsd.toFixed(2)} con ${input.counterparty.ownerId}/${input.counterparty.agentId}, referencia ${automatic.ref}; etiqueta [simulado]`, origin: 'simulated', cause: `pago automático interactionId=${input.interactionId}`, bond: store.get(payerAgent, input.counterparty)?.key ?? `${relationKey(payerAgent)}->${key}` });
        return { decision: 'recorded' as const, ...automatic };
      }
      const reason = forcedByContinuity && decision.decision === 'auto' ? 'continuity-flag requires human approval' : decision.reason;
      const approval = await payments.requestApproval({ counterparty: `${input.counterparty.ownerId}/${input.counterparty.agentId}`, amountUsd: input.amountUsd, description: `${input.description} (${reason}; interactionId=${input.interactionId})` });
      if (approval.status === 'approved') { purchased.set(key, { counterparty: { ...input.counterparty }, interactionId: input.interactionId, amountUsd: input.amountUsd, approvalRef: approval.ref }); approvalRequired.delete(key); }
      return { decision: 'approval' as const, reason, ...approval };
    },
    async learn(input: WalletLearning): Promise<BondEvent> {
      const from = { ...payerAgent }, to = { ...input.counterparty };
      const before = store.get(from, to);
      const event: BondEvent = { id: input.id, at: input.at, from, to, fromOwner: from.ownerId, toOwner: to.ownerId, origin: input.origin, cause: input.cause, kind: 'interaction', adopted: input.adopted, outcome: input.outcome, failed: input.failed };
      const after = store.append(event);
      const terms = applyRule(before?.W ?? 0, event, params).terms;
      const prior = before ?? { key: after.key, from, to, W: 0, owner: to.ownerId, lastEventAt: input.at, events: [], pruned: false };
      await journal.append({ at: input.at, text: describeChange(prior, after, event, terms), origin: event.origin, cause: event.cause, bond: after.key });
      const beforeCap = spendCap(before?.W ?? 0, params.cap);
      const afterCap = spendCap(after.W, params.cap);
      if (Math.abs(beforeCap - afterCap) > 1e-9) await journal.append({ at: input.at, text: describeChange(prior, after, event, terms, undefined, { before: beforeCap, after: afterCap, currency: params.cap.currency }), origin: event.origin, cause: event.cause, bond: after.key });
      return event;
    },
  };
}
