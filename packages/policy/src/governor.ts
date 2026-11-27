// Gobernador: punto único que se invoca antes de cada llamada a un modelo, tool, red,
// máquina, archivo o pago. Encadena, en este orden y cortando al primer "no":
//   1. motor de reglas (deny gana);
//   2. guardia de red, solo para net.fetch;
//   3. aprobación humana si la regla lo exige (pausa hasta respuesta o timeout);
//   4. reserva de presupuesto (tokens, USD y llamadas).
// Cada veredicto final se registra en la auditoría con hash encadenado. Si la auditoría
// falla, la acción no se permite (fail closed) y la reserva ya tomada se cancela.

import { redactText, redactValue } from './redact.ts';
import { evaluate, parseAction, type CompiledPolicy } from './policy.ts';
import { BudgetManager, type CounterStore, type Reservation, type Usage } from './budget.ts';
import { awaitApproval, type ApprovalQueue, type ApprovalRequest } from './approval.ts';
import { createNetworkGuard, type NetworkGuard, type NetworkPolicy, type Resolver } from './network.ts';
import type { AuditLog, AuditStage } from './audit.ts';
import type { Action, Cost, Decision } from './types.ts';

export interface GovernorOptions {
  policy: CompiledPolicy;
  budgets?: { store?: CounterStore; holdTtlMs?: number };
  network?: { policy?: NetworkPolicy; resolver?: Resolver };
  approvals?: { queue: ApprovalQueue; timeoutMs: number };
  audit?: AuditLog;
  now?: () => number;
}

export type DenyStage = Exclude<AuditStage, 'allowed'>;

export type Verdict =
  | { allowed: true; decision: Decision; reservation: Reservation; approval: ApprovalRequest | undefined }
  | {
      allowed: false;
      stage: DenyStage;
      decision: Decision;
      reason: string;
      approval: ApprovalRequest | undefined;
    };

export interface Governor {
  readonly budgets: BudgetManager;
  govern(action: Action): Promise<Verdict>;
  // Liquida una reserva con el costo real; sin costo, cobra lo reservado.
  settle(reservationId: string, actual?: Cost): Promise<Usage>;
  // Libera una reserva sin cobrar (p. ej. la llamada no llegó a ejecutarse).
  cancel(reservationId: string): Promise<void>;
}

function summarize(action: Action): string {
  const attributes = JSON.stringify(redactValue(action.attributes));
  return redactText(`${action.kind} "${action.name}" ${attributes}`);
}

export function createGovernor(options: GovernorOptions): Governor {
  const now = options.now ?? Date.now;
  const budgets = new BudgetManager({
    rules: options.policy.budgets,
    store: options.budgets?.store,
    holdTtlMs: options.budgets?.holdTtlMs,
    now,
  });
  // La guardia existe siempre: sin configuración, net.fetch aplica la política segura por omisión.
  const network: NetworkGuard = createNetworkGuard(options.network?.policy, options.network?.resolver);
  const approvals = options.approvals;
  const audit = options.audit;

  const record = async (
    action: Action,
    decision: Decision,
    stage: AuditStage,
    outcome: 'allow' | 'deny',
    reason: string,
  ): Promise<void> => {
    if (audit === undefined) return;
    await audit.record({
      kind: action.kind,
      name: redactText(action.name),
      subject: { ...action.subject },
      outcome,
      stage,
      ruleId: decision.rule?.id ?? null,
      reason: redactText(reason),
    });
  };

  return {
    budgets,

    async govern(input: Action): Promise<Verdict> {
      const action = parseAction(input);
      const decision = evaluate(options.policy, action);
      let approval: ApprovalRequest | undefined;

      const deny = async (stage: DenyStage, reason: string): Promise<Verdict> => {
        await record(action, decision, stage, 'deny', reason);
        return { allowed: false, stage, decision, reason, approval };
      };

      if (decision.outcome === 'deny') return deny('policy', decision.explanation);

      if (action.kind === 'net.fetch') {
        const check = await network.check(action.name);
        if (!check.allowed) return deny('network', `${check.code}: ${check.reason}`);
      }

      if (decision.outcome === 'require-approval') {
        if (approvals === undefined) {
          return deny('approval', 'la regla exige aprobación humana y no hay cola de aprobaciones configurada');
        }
        const request = approvals.queue.create({
          kind: action.kind,
          summary: summarize(action),
          subject: action.subject,
          ttlMs: approvals.timeoutMs,
        });
        approval = await awaitApproval(approvals.queue, request.id, { timeoutMs: approvals.timeoutMs });
        if (approval.status !== 'approved') {
          const why = approval.reason === undefined ? '' : `: ${approval.reason}`;
          return deny('approval', `aprobación ${approval.status}${why}`);
        }
      }

      const reserved = await budgets.reserve(action.subject, action.estimate);
      if (!reserved.ok) {
        const { budgetId, dimension, current, requested, limit } = reserved;
        return deny(
          'budget',
          `presupuesto "${budgetId}" excedido en ${dimension}: ${current} + ${requested} > ${limit}`,
        );
      }

      try {
        await record(action, decision, 'allowed', 'allow', 'permitido');
      } catch (error) {
        await budgets.cancel(reserved.reservation.id);
        throw error;
      }
      return { allowed: true, decision, reservation: reserved.reservation, approval };
    },

    settle(reservationId: string, actual?: Cost): Promise<Usage> {
      return budgets.settle(reservationId, actual);
    },

    cancel(reservationId: string): Promise<void> {
      return budgets.cancel(reservationId);
    },
  };
}
