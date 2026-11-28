import type { BondEvent, AgentRef } from '../src/types.ts';
export const from: AgentRef = { agentId: 'agent-A', ownerId: 'alice' };
export const to: AgentRef = { agentId: 'agent-B', ownerId: 'bob' };
export function interaction(id: string, overrides: Record<string, unknown> = {}): BondEvent {
  const day = String(Math.min(Number(id.replace(/\D/g, '') || '1'), 28)).padStart(2, '0');
  return { id, at: `2026-11-${day}T00:00:00.000Z`, from, to, fromOwner: from.ownerId, toOwner: to.ownerId, origin: 'real', cause: 'adoptó el resultado y salió bien', kind: 'interaction', adopted: 1, outcome: 0.9, failed: 0, ...overrides } as BondEvent;
}

