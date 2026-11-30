import { BondStore, consolidate, diffNetworks, type NetworkDiff, type RuleParams } from '../../standing-core/src/index.ts';
import type { JournalPort, SleepPort, SleepRecord } from '../../standing-ports/src/index.ts';

export interface NightParams extends RuleParams { pruneThreshold: number }
export interface NightConfig { store: BondStore; sleep: SleepPort; journal: JournalPort; now: () => Date; params: NightParams }
export async function runNight(config: NightConfig) {
  const { store, sleep, journal, params } = config;
  // SUP-08: invoke before the Sprite sleeps or after it wakes; no process runs during sleep.
  const changes = consolidate(store, { now: config.now().toISOString(), params, pruneThreshold: params.pruneThreshold });
  for (const change of changes) {
    const bond = store.list().find((item) => item.key === change.key);
    const cause = change.pruned ? `pruned during consolidation (SUP-08), threshold ${params.pruneThreshold}` : 'decay during consolidation (SUP-08)';
    await journal.append({ at: config.now().toISOString(), text: `Consolidation ${change.key}: W ${change.before.toFixed(3)} → ${change.after.toFixed(3)}; cause: ${cause}`, origin: 'real', cause, bond: bond?.key ?? change.key });
  }
  const checkpoint = await sleep.checkpoint(`standing-${config.now().toISOString()}`, JSON.stringify(store.snapshot()));
  return { changes, checkpoint };
}
export async function wake(input: { store: BondStore; sleep: SleepPort; previous?: SleepRecord | null }): Promise<{ checkpointId?: string; diff: NetworkDiff }> {
  const last = input.previous === undefined ? (await input.sleep.list()).at(-1) : input.previous;
  if (!last) return { diff: { added: input.store.list().map(({ key }) => key).sort(), removed: [], changed: [] } };
  const snapshot = JSON.parse(await input.sleep.read(last.id)) as Parameters<BondStore['restore']>[0];
  const before = new BondStore(input.store.ruleParams, snapshot).list();
  return { checkpointId: last.id, diff: diffNetworks(before, input.store.list()) };
}
