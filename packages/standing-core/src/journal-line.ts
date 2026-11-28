import type { BondEvent, BondState, Change, Tier } from './types.ts';
import type { RuleTerms } from './rule.ts';
export interface CapChange { before: number; after: number; currency?: string }
function money(value: number, currency: string): string { return new Intl.NumberFormat('es-CR', { style: 'currency', currency }).format(value); }
export function dominantTerm(terms: RuleTerms): 'refuerzo' | 'castigo' | 'olvido' | 'corrección humana' {
  const magnitude = { reinforce: Math.abs(terms.reinforce), punish: Math.abs(terms.punish), forget: Math.abs(terms.forget) };
  if (magnitude.reinforce === 0 && magnitude.punish === 0 && magnitude.forget === 0) return 'corrección humana';
  if (magnitude.reinforce >= magnitude.punish && magnitude.reinforce >= magnitude.forget) return 'refuerzo';
  return magnitude.punish >= magnitude.forget ? 'castigo' : 'olvido';
}
export function describeChange(before: BondState, after: BondState, event: BondEvent, terms: RuleTerms, tierChange?: Change<Tier>, capChange?: CapChange, judgment?: { r: number; rationale: string }): string {
  const dominant = dominantTerm(terms);
  const trace = `evento ${event.id}${judgment === undefined ? '' : `; juicio Jev r=${judgment.r.toFixed(3)}, justificación: ${judgment.rationale}`}`;
  const origin = `[${event.origin === 'real' ? 'real' : event.origin === 'seeded' ? 'sembrado' : 'simulado'}]`;
  if (capChange) return `El tope de ${after.to.agentId} (dueño ${after.owner}) ${capChange.after >= capChange.before ? 'subió' : 'bajó'} de ${money(capChange.before, capChange.currency ?? 'USD')} a ${money(capChange.after, capChange.currency ?? 'USD')} porque ${event.cause}; ${dominant}; ${trace} ${origin}`;
  if (tierChange) return `El nivel de ${after.to.agentId} (dueño ${after.owner}) cambió de ${tierChange.before.name} a ${tierChange.after.name} porque ${event.cause}; ${dominant}; ${trace} ${origin}`;
  return `El lazo de ${before.from.agentId} hacia ${after.to.agentId} (dueño ${after.owner}) ${after.W >= before.W ? 'subió' : 'bajó'} de ${before.W.toFixed(3)} a ${after.W.toFixed(3)} porque ${event.cause}; dominó el término de ${dominant}; ${trace} ${origin}`;
}
