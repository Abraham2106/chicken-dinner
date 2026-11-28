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
        await input.journal.append({ at: new Date().toISOString(), text: `Se ignoró la corrección REVERTIR ${correction.eventId}: no existe ningún evento con ese ID; no se inventó dueño`, origin: 'real', cause: 'corrección humana ignorada: evento inexistente', bond: 'inexistente' });
        continue;
      }
      const eventIndex = bond.events.findIndex((event) => event.id === correction.eventId);
      const target = new BondStore(input.store.ruleParams);
      for (const event of bond.events.slice(0, eventIndex)) target.append(event);
      value = target.get(bond.from.agentId, bond.to.agentId)?.W ?? 0;
      fromId = bond.from.agentId; toId = bond.to.agentId; signature = `revert:${correction.eventId}`; cause = `corrección humana revirtió ${correction.eventId}`;
    } else {
      fromId = correction.from; toId = correction.to; value = Number(correction.value);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`Corrección ${index} requiere un valor entre 0 y 1`);
      signature = `correct:${fromId}->${toId}:${value}`; cause = `corrección humana del diario (${signature})`;
    }
    const fromBond = input.store.get(fromId, toId);
    const toBond = input.store.get(fromId, toId);
    if (!fromBond && !toBond) {
      await input.journal.append({ at: new Date().toISOString(), text: `Se ignoró la corrección ${fromId} → ${toId}: el lazo no existe; no se inventó dueño`, origin: 'real', cause: 'corrección humana ignorada: lazo inexistente', bond: `${fromId}->${toId}` });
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
    await input.journal.append({ at, text: `Corrección humana fijó el lazo ${fromId} → ${toId} en ${value.toFixed(3)} (antes ${before.toFixed(3)}); causa: ${cause}`, origin: 'real', cause, bond: after.key });
    applied.push(event);
  }
  return applied;
}
