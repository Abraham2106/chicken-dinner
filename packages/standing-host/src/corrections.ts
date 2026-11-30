import { BondStore, type AgentRef, type BondEvent } from '../../standing-core/src/index.ts';
import type { JournalPort } from '../../standing-ports/src/index.ts';

export async function applyCorrections(input: { journal: JournalPort; store: BondStore }) {
  const corrections = await input.journal.readCorrections();
  const applied: BondEvent[] = [];
  for (const [index, correction] of corrections.entries()) {
    let fromId: string; let toId: string; let value: number; let signature: string; let cause: string;
    if (correction.type === 'revert') {
      const bond = input.store.list().find((candidate) => candidate.events.some((event) => event.id === correction.eventId));
      if (!bond) {
        await input.journal.append({ at: new Date().toISOString(), text: `Ignored correction REVERT ${correction.eventId}: no event has that ID; no owner was inferred`, origin: 'real', cause: 'human correction ignored: event not found', bond: 'unknown' });
        continue;
      }
      const eventIndex = bond.events.findIndex((event) => event.id === correction.eventId);
      const target = new BondStore(input.store.ruleParams);
      for (const event of bond.events.slice(0, eventIndex)) target.append(event);
      value = target.get(bond.from, bond.to)?.W ?? 0;
      fromId = bond.from.agentId; toId = bond.to.agentId; signature = `revert:${correction.eventId}`; cause = `human correction reverted ${correction.eventId}`;
    } else {
      fromId = correction.from; toId = correction.to; value = Number(correction.value);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`Correction ${index} requires a value from 0 to 1`);
      signature = `correct:${fromId}->${toId}:${value}`; cause = `human correction from the journal (${signature})`;
    }
    const fromBond = input.store.get(fromId, toId);
    const toBond = input.store.get(fromId, toId);
    if (!fromBond && !toBond) {
      await input.journal.append({ at: new Date().toISOString(), text: `Ignored correction ${fromId} → ${toId}: relationship not found; no owner was inferred`, origin: 'real', cause: 'human correction ignored: relationship not found', bond: `${fromId}->${toId}` });
      continue;
    }
    const from: AgentRef = fromBond?.from ?? { agentId: fromId, ownerId: fromId };
    const to: AgentRef = toBond?.to ?? { agentId: toId, ownerId: toId };
    const id = `human-correction:${encodeURIComponent(signature)}`;
    if (fromBond?.events.some((event) => event.id === id)) continue;
    const at = fromBond?.lastEventAt ?? new Date().toISOString();
    const event: BondEvent = { id, at, from, to, fromOwner: from.ownerId, toOwner: to.ownerId, origin: 'real', cause, kind: 'human-correction', value };
    const before = fromBond?.W ?? 0;
    const after = input.store.append(event);
    await input.journal.append({ at, text: `Human correction set the relationship ${fromId} → ${toId} to ${value.toFixed(3)} (previously ${before.toFixed(3)}); cause: ${cause}`, origin: 'real', cause, bond: after.key });
    applied.push(event);
  }
  return applied;
}
