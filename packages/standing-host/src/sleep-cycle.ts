import { join } from 'node:path';
import { createCheckpointManager, createCliControl, createLocalFileStore, createProcessCommandExecutor } from '../../checkpoints/src/index.ts';
import {
  compareSnapshots, sampleClock, SleepDetector, systemClockSource, WakeGate, type ClockSnapshot, type ClockSource,
} from '../../sprite-runtime/src/index.ts';
import { createCheckpointSleepAdapter, type SleepPort } from '../../standing-ports/src/index.ts';
import { runNight, wake, type NightConfig } from './night.ts';

export type SavedClock = Omit<ClockSnapshot, 'monotonicNs' | 'pid1StartTicks'> & {
  monotonicNs: string;
  pid1StartTicks: string;
};

export function createSpriteSleepPort(stateDir: string): SleepPort {
  const files = createLocalFileStore();
  const control = createCliControl({ executor: createProcessCommandExecutor(), mode: 'sprite-env' });
  const manager = createCheckpointManager({ files, control, ledgerPath: join(stateDir, 'checkpoints.jsonl') });
  return createCheckpointSleepAdapter(manager, files, undefined, join(stateDir, 'snapshots'));
}

export function createSleepCycle(options: {
  source?: ClockSource;
  previous?: SavedClock;
} = {}) {
  const source = options.source ?? systemClockSource;
  const gate = new WakeGate({ detector: new SleepDetector({ source }) });
  const previous = options.previous;
  const startup = previous && compareSnapshots({
    ...previous, monotonicNs: BigInt(previous.monotonicNs), pid1StartTicks: BigInt(previous.pid1StartTicks),
  }, sampleClock(source));
  let coldWake = Boolean(startup && (startup.bootIdChanged || startup.pid1StartChanged));
  gate.check();
  return {
    snapshot(): SavedClock {
      const sample = sampleClock(source);
      return { ...sample, monotonicNs: String(sample.monotonicNs), pid1StartTicks: String(sample.pid1StartTicks) };
    },
    needsConsolidation(): boolean {
      const decision = gate.check();
      return coldWake || !decision.allowed;
    },
    async consolidate(config: NightConfig) {
      const last = (await config.sleep.list()).at(-1) ?? null;
      const night = await runNight(config);
      const { diff } = await wake({ store: config.store, sleep: config.sleep, previous: last });
      const text = `Consolidación al despertar, checkpoint ${night.checkpoint.id}: ${JSON.stringify(diff)}`;
      await config.journal.append({
        at: config.now().toISOString(), text, origin: 'real',
        cause: last ? `diff contra el checkpoint ${last.id}` : 'primer checkpoint de Standing', bond: 'red',
      });
      return text;
    },
    complete(finding: string) {
      if (gate.pendingQuestion) gate.reconcile([finding], source.wallMs());
      coldWake = false;
    },
  };
}
