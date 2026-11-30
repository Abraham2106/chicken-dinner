import { applyRule, StandingError } from './rule.ts';
import { bondKey, type AgentRef, type BondEvent, type BondKey, type BondState, type RuleParams } from './types.ts';
export interface BondSnapshot { version: 1; events: BondEvent[]; pruned: BondKey[] }
export function validateEvent(event: BondEvent): void {
  if (!event.from.agentId.trim() || !event.to.agentId.trim() || !event.fromOwner.trim() || !event.toOwner.trim()) throw new StandingError('standing.owner_required', 'Each agent and relationship requires an owner');
  if (event.fromOwner !== event.from.ownerId || event.toOwner !== event.to.ownerId) throw new StandingError('standing.invalid_argument', 'Event owners must match AgentRef');
  if (!event.id.trim() || !event.cause.trim() || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(event.at) || !Number.isFinite(Date.parse(event.at))) throw new StandingError('standing.invalid_argument', 'An event requires an ID, an ISO timestamp, and a cause');
  if (!['real', 'seeded', 'simulated'].includes(event.origin)) throw new StandingError('standing.invalid_argument', 'Invalid event origin');
}
export function replay(events: readonly BondEvent[], params: RuleParams): Map<BondKey, BondState> {
  const states = new Map<BondKey, BondState>();
  for (const event of events) {
    validateEvent(event);
    const key = bondKey(event.from, event.to);
    let state = states.get(key);
    if (!state) { state = { key, from: { ...event.from }, to: { ...event.to }, W: 0, owner: event.toOwner, lastEventAt: event.at, events: [], pruned: false }; states.set(key, state); }
    if (state.owner !== event.toOwner) throw new StandingError('standing.invalid_argument', `The owner of ${key} changed`);
    state.W = applyRule(state.W, event, params).next;
    state.lastEventAt = event.at;
    state.events.push(structuredClone(event));
    state.pruned = false;
  }
  return states;
}
export class BondStore {
  private readonly events: BondEvent[] = [];
  private readonly pruned = new Set<BondKey>();
  private readonly states = new Map<BondKey, BondState>();
  private recalculations = 0;
  private readonly params: RuleParams;
  constructor(params: RuleParams, snapshot?: BondSnapshot) { this.params = params; if (snapshot) this.restore(snapshot); }
  get recalculationCount(): number { return this.recalculations; }
  get ruleParams(): RuleParams { return { ...this.params }; }
  append(event: BondEvent): BondState {
    validateEvent(event);
    const key = bondKey(event.from, event.to);
    const previous = this.states.get(key);
    if (previous && previous.owner !== event.toOwner) throw new StandingError('standing.invalid_argument', `The owner of ${key} changed`);
    const rebuilt = replay([...(previous?.events ?? []), structuredClone(event)], this.params).get(key);
    if (!rebuilt) throw new StandingError('standing.invalid_argument', 'Could not replay the relationship');
    this.events.push(structuredClone(event)); this.pruned.delete(key); this.states.set(key, rebuilt); this.recalculations += 1;
    return structuredClone(rebuilt);
  }
  get(from: string | AgentRef, to: string | AgentRef): BondState | undefined {
    const state = typeof from !== 'string' && typeof to !== 'string'
      ? this.states.get(bondKey(from, to))
      : typeof from === 'string' && typeof to === 'string'
        ? (() => { const matches = [...this.states.values()].filter((item) => item.from.agentId === from && item.to.agentId === to); return matches.length === 1 ? matches[0] : undefined; })()
        : undefined;
    return state ? structuredClone({ ...state, pruned: this.pruned.has(state.key) }) : undefined;
  }
  list(): BondState[] { return [...this.states.values()].map((state) => structuredClone({ ...state, pruned: this.pruned.has(state.key) })); }
  markPruned(key: BondKey): void { if (!this.states.has(key)) throw new StandingError('standing.invalid_argument', `Relationship not found: ${key}`); this.pruned.add(key); }
  snapshot(): BondSnapshot { return { version: 1, events: structuredClone(this.events), pruned: [...this.pruned].sort() }; }
  restore(snapshot: BondSnapshot): void {
    if (snapshot.version !== 1 || !Array.isArray(snapshot.events) || !Array.isArray(snapshot.pruned)) throw new StandingError('standing.invalid_argument', 'Invalid snapshot');
    const rebuilt = replay(snapshot.events, this.params);
    this.events.splice(0, this.events.length, ...structuredClone(snapshot.events)); this.states.clear();
    for (const [key, state] of rebuilt) this.states.set(key, state);
    this.pruned.clear();
    for (const key of snapshot.pruned) { if (!rebuilt.has(key)) throw new StandingError('standing.invalid_argument', `Pruned relationship has no history: ${key}`); this.pruned.add(key); }
    this.recalculations += rebuilt.size;
  }
}







