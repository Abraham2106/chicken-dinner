import { bondKey, type BondEvent, type BondKey, type BondState, type RuleParams } from './types.ts';
import { BondStore } from './store.ts';
export interface ConsolidateOptions { now: string; params: RuleParams; pruneThreshold: number }
export interface ConsolidationChange { key: BondKey; before: number; after: number; pruned: boolean }
export function consolidate(store: BondStore, options: ConsolidateOptions): ConsolidationChange[] {
  const nowMs = Date.parse(options.now);
  if (!Number.isFinite(nowMs) || !Number.isFinite(options.pruneThreshold) || options.pruneThreshold < 0 || options.pruneThreshold > 1) throw new RangeError('Fecha o umbral inválido');
  const configured = store.ruleParams;
  if (configured.eta0 !== options.params.eta0 || configured.etaPlus !== options.params.etaPlus || configured.etaMinus !== options.params.etaMinus || configured.lambda !== options.params.lambda) throw new RangeError('params debe coincidir con el BondStore');
  const changes: ConsolidationChange[] = [];
  for (const bond of store.list()) {
    const elapsedDays = Math.max(0, (nowMs - Date.parse(bond.lastEventAt)) / 86_400_000);
    if (elapsedDays > 0) {
      const event: BondEvent = { id: `decay:${bond.key}:${options.now}`, at: options.now, from: bond.from, to: bond.to, fromOwner: bond.from.ownerId, toOwner: bond.to.ownerId, origin: 'real', cause: `Consolidación tras ${elapsedDays} días`, kind: 'decay', elapsedDays };
      store.append(event);
    }
    const afterDecay = store.get(bond.from, bond.to)!;
    const pruned = afterDecay.W < options.pruneThreshold;
    if (pruned) store.markPruned(afterDecay.key);
    if (afterDecay.W !== bond.W || pruned !== bond.pruned) changes.push({ key: bondKey(bond.from, bond.to), before: bond.W, after: afterDecay.W, pruned });
  }
  return changes;
}
export interface NetworkDiff { added: BondKey[]; removed: BondKey[]; changed: Array<{ key: BondKey; before: number; after: number }> }
function asMap(network: readonly BondState[] | ReadonlyMap<BondKey, BondState>): Map<BondKey, BondState> { if (Array.isArray(network)) return new Map((network as readonly BondState[]).map((bond) => [bond.key, bond])); return new Map(network as ReadonlyMap<BondKey, BondState>); }
export function diffNetworks(before: readonly BondState[] | ReadonlyMap<BondKey, BondState>, after: readonly BondState[] | ReadonlyMap<BondKey, BondState>): NetworkDiff {
  const oldMap = asMap(before); const newMap = asMap(after);
  const added: BondKey[] = []; const removed: BondKey[] = []; const changed: NetworkDiff['changed'] = [];
  for (const [key, current] of newMap) { const old = oldMap.get(key); if (!old) added.push(key); else if (old.W !== current.W) changed.push({ key, before: old.W, after: current.W }); }
  for (const [key, previous] of oldMap) if (!previous.pruned && (!newMap.has(key) || newMap.get(key)?.pruned)) removed.push(key);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort((a, b) => a.key.localeCompare(b.key)) };
}


