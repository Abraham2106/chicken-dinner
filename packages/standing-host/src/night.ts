import { BondStore, consolidate, diffNetworks, type NetworkDiff, type RuleParams } from '../../standing-core/src/index.ts';
import type { JournalPort, SleepPort } from '../../standing-ports/src/index.ts';

export interface NightParams extends RuleParams { pruneThreshold: number }
export interface NightConfig { store: BondStore; sleep: SleepPort; journal: JournalPort; now: () => Date; params: NightParams }
export async function runNight(config: NightConfig) {
  const { store, sleep, journal, params } = config;
  // SUP-08: invoke before the Sprite sleeps or after it wakes; no process runs during sleep.
  const changes = consolidate(store, { now: config.now().toISOString(), params, pruneThreshold: params.pruneThreshold });
  for (const change of changes.filter((item) => item.pruned)) {
    const bond = store.list().find((item) => item.key === change.key);
    await journal.append({ at: config.now().toISOString(), text: `Se podó el lazo ${change.key}: W ${change.before.toFixed(3)} → ${change.after.toFixed(3)} por quedar bajo el umbral ${params.pruneThreshold}; olvido nocturno [real]`, origin: 'real', cause: `poda por consolidación (SUP-08), umbral ${params.pruneThreshold}`, bond: bond?.key ?? change.key });
  }
  const checkpoint = await sleep.checkpoint(`standing-${config.now().toISOString()}`, JSON.stringify(store.snapshot()));
  return { changes, checkpoint };
}
export async function wake(input: { store: BondStore; sleep: SleepPort }): Promise<{ checkpointId?: string; diff: NetworkDiff }> {
  const checkpoints = await input.sleep.list();
  const last = checkpoints.at(-1);
  if (!last) return { diff: { added: input.store.list().map(({ key }) => key).sort(), removed: [], changed: [] } };
  const snapshot = JSON.parse(await input.sleep.read(last.id)) as Parameters<BondStore['restore']>[0];
  const before = new BondStore(input.store.ruleParams, snapshot).list();
  return { checkpointId: last.id, diff: diffNetworks(before, input.store.list()) };
}
