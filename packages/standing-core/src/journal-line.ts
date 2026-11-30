import type { BondEvent, BondState, Change, Tier } from './types.ts';
import type { RuleTerms } from './rule.ts';
export interface CapChange { before: number; after: number; currency?: string }
function money(value: number, currency: string): string { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value); }
export function dominantTerm(terms: RuleTerms): 'reinforcement' | 'penalty' | 'decay' | 'human correction' {
  const magnitude = { reinforce: Math.abs(terms.reinforce), punish: Math.abs(terms.punish), forget: Math.abs(terms.forget) };
  if (magnitude.reinforce === 0 && magnitude.punish === 0 && magnitude.forget === 0) return 'human correction';
  if (magnitude.reinforce >= magnitude.punish && magnitude.reinforce >= magnitude.forget) return 'reinforcement';
  return magnitude.punish >= magnitude.forget ? 'penalty' : 'decay';
}
export function describeChange(before: BondState, after: BondState, event: BondEvent, terms: RuleTerms, tierChange?: Change<Tier>, capChange?: CapChange, judgment?: { r: number; rationale: string }): string {
  const dominant = dominantTerm(terms);
  const trace = `event ${event.id}${judgment === undefined ? '' : `; Jev judgment r=${judgment.r.toFixed(3)}, rationale: ${judgment.rationale}`}`;
  const origin = `[${event.origin}]`;
  if (capChange) return `The spending limit for ${after.to.agentId} (owner ${after.owner}) ${capChange.after >= capChange.before ? 'rose' : 'fell'} from ${money(capChange.before, capChange.currency ?? 'USD')} to ${money(capChange.after, capChange.currency ?? 'USD')} because ${event.cause}; ${dominant}; ${trace} ${origin}`;
  if (tierChange) return `The tier for ${after.to.agentId} (owner ${after.owner}) changed from ${tierChange.before.name} to ${tierChange.after.name} because ${event.cause}; ${dominant}; ${trace} ${origin}`;
  return `The relationship from ${before.from.agentId} to ${after.to.agentId} (owner ${after.owner}) ${after.W >= before.W ? 'rose' : 'fell'} from ${before.W.toFixed(3)} to ${after.W.toFixed(3)} because ${event.cause}; dominant term: ${dominant}; ${trace} ${origin}`;
}
