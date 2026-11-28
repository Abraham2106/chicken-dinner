// Escalado y propuestas. Cuando un criterio falla en 3 corridas distintas dentro de
// 14 días se crea una propuesta de cambio al markdown de instrucciones, con diff
// unificado y estado `pending`. Este módulo NUNCA aplica el diff: `decideProposal`
// solo registra la decisión de un humano explícito.
// Fuente de la regla: https://fly.io/blog/holding-the-door-for-agents/

import { ScorerError } from './errors.ts';
import { unifiedDiff } from './diff.ts';
import { distinctRuns, failuresInWindow } from './ledger.ts';
import {
  DEFAULT_POLICY,
  type Clock,
  type Criterion,
  type Decision,
  type EscalationPolicy,
  type FailureLedger,
  type GenerateOptions,
  type ParsedCriteria,
  type Proposal,
  type ProposalStore,
} from './types.ts';

export interface Escalation {
  readonly criterion: Criterion;
  readonly runIds: readonly string[];
  readonly reasons: readonly string[];
}

function validatePolicy(policy: EscalationPolicy): void {
  if (!Number.isInteger(policy.threshold) || policy.threshold < 2) {
    throw new ScorerError('invalid_option', 'threshold debe ser un entero >= 2');
  }
  if (!Number.isInteger(policy.windowDays) || policy.windowDays <= 0) {
    throw new ScorerError('invalid_option', 'windowDays debe ser un entero > 0');
  }
}

export async function findEscalations(
  criteria: ParsedCriteria,
  ledger: FailureLedger,
  options: GenerateOptions = {},
): Promise<readonly Escalation[]> {
  const policy = options.policy ?? DEFAULT_POLICY;
  validatePolicy(policy);
  const now = options.clock?.now() ?? Date.now();
  const out: Escalation[] = [];
  for (const criterion of criteria.criteria) {
    const failures = failuresInWindow(await ledger.list(criterion.id), now, policy.windowDays);
    const runIds = distinctRuns(failures);
    if (runIds.length < policy.threshold) continue;
    const reasons = [...new Set(failures.map((failure) => failure.reason))].slice(0, 3);
    out.push({ criterion, runIds, reasons });
  }
  return out;
}

function proposedMarkdown(parsed: ParsedCriteria, escalation: Escalation, policy: EscalationPolicy): string {
  const base = parsed.raw.endsWith('\n') ? parsed.raw : `${parsed.raw}\n`;
  const reasons = escalation.reasons.map((reason) => `    - ${reason}`).join('\n');
  const section = [
    '',
    `## Propuesta de refuerzo: ${escalation.criterion.id} (pendiente de aprobación humana)`,
    '',
    `- Criterio: ${escalation.criterion.text}`,
    `- Historial: ${escalation.runIds.length} corridas fallidas en ${policy.windowDays} días (umbral ${policy.threshold}).`,
    '- Motivos observados:',
    reasons || '    - (sin motivo registrado)',
    `- Acción propuesta: antes de cerrar una corrida, reverificar «${escalation.criterion.id}» y adjuntar la evidencia que lo respalde.`,
    '',
  ].join('\n');
  return base + section;
}

export async function generateProposals(
  criteria: ParsedCriteria,
  ledger: FailureLedger,
  proposals: ProposalStore,
  options: GenerateOptions = {},
): Promise<readonly Proposal[]> {
  const policy = options.policy ?? DEFAULT_POLICY;
  validatePolicy(policy);
  const now = options.clock?.now() ?? Date.now();
  const created: Proposal[] = [];
  for (const escalation of await findEscalations(criteria, ledger, options)) {
    const id = `propuesta-${escalation.criterion.id}`;
    if (await proposals.hasForCriterion(escalation.criterion.id)) continue;
    const rationale = `«${escalation.criterion.text}» falló en ${escalation.runIds.length} corridas distintas ` +
      `en ${policy.windowDays} días (umbral ${policy.threshold}); corridas: ${escalation.runIds.join(', ')}.`;
    const next = proposedMarkdown(criteria, escalation, policy);
    const diff = unifiedDiff(criteria.raw, next, {
      from: criteria.source,
      to: `${criteria.source} (propuesta ${id}, sin aplicar)`,
    });
    if (diff.length === 0) {
      throw new ScorerError('invalid_criteria', `no se pudo construir el diff para ${escalation.criterion.id}`);
    }
    created.push(
      await proposals.save({
        id,
        criterionId: escalation.criterion.id,
        criterionText: escalation.criterion.text,
        runIds: [...escalation.runIds],
        at: new Date(now).toISOString(),
        status: 'pending',
        file: criteria.source,
        diff,
        rationale,
        decidedAt: null,
        decidedBy: null,
        decisionNote: null,
      }),
    );
  }
  return created;
}

export async function decideProposal(
  store: ProposalStore,
  id: string,
  decision: Decision,
  clock?: Clock,
): Promise<Proposal> {
  if (decision.decision !== 'approved' && decision.decision !== 'rejected') {
    throw new ScorerError('invalid_decision', `decisión desconocida: ${String(decision.decision)}`);
  }
  const actor = typeof decision.actor === 'string' ? decision.actor.trim() : '';
  if (actor.length === 0) {
    throw new ScorerError('invalid_decision', 'se requiere el identificador de un humano que decida');
  }
  const current = await store.get(id);
  if (current === null) throw new ScorerError('invalid_decision', `no existe la propuesta ${id}`);
  if (current.status !== 'pending') {
    throw new ScorerError('invalid_decision', `la propuesta ${id} ya está ${current.status}`);
  }
  const now = clock?.now() ?? Date.now();
  return store.replace({
    ...current,
    status: decision.decision,
    decidedAt: new Date(now).toISOString(),
    decidedBy: actor,
    decisionNote: decision.note ?? null,
  });
}
