export interface AgentRef { agentId: string; ownerId: string }
export type BondKey = `${string}->${string}`;
export type Origin = 'real' | 'seeded' | 'simulated';
interface BondEventBase { id: string; at: string; from: AgentRef; to: AgentRef; fromOwner: string; toOwner: string; origin: Origin; cause: string }
export type BondEvent =
  | (BondEventBase & { kind: 'interaction'; adopted: 0 | 1; outcome: number; failed: 0 | 1 })
  | (BondEventBase & { kind: 'continuity-flag' })
  | (BondEventBase & { kind: 'human-correction'; value: number })
  | (BondEventBase & { kind: 'decay'; elapsedDays: number });
export interface RuleParams { eta0: number; etaPlus: number; etaMinus: number; lambda: number }
export interface Tier { name: string; minW: number; tools: string }
export interface SpendCap { floor: number; ceiling: number; exponent: number; currency: string }
export interface BondState { key: BondKey; from: AgentRef; to: AgentRef; W: number; owner: string; lastEventAt: string; events: BondEvent[]; pruned: boolean }
export interface Change<T> { before: T; after: T }
export function bondKey(from: AgentRef, to: AgentRef): BondKey {
  const keyPart = (agent: AgentRef) => `${JSON.stringify(agent.ownerId)}:${JSON.stringify(agent.agentId)}`;
  return `${keyPart(from)}->${keyPart(to)}`;
}
