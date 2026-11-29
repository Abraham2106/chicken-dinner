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

// Latido para detectar la suspensión de un Sprite. Medido en anfitrion-1 el
// 29 nov 2026: durante la suspensión el proceso no corre (137 s sin latidos)
// pero el reloj monotónico avanza igual que el de pared (diferencia de 4 ms),
// así que la comparación de relojes de WakeGate nunca dispara. Lo que sí delata
// la suspensión es el hueco entre latidos.
export type Heartbeat = (beat: () => void) => () => void;
export const DEFAULT_PAUSE_MS = 5_000;
const intervalHeartbeat: Heartbeat = (beat) => {
  const timer = setInterval(beat, 1_000);
  timer.unref();
  return () => clearInterval(timer);
};

export function createSleepCycle(options: {
  source?: ClockSource;
  previous?: SavedClock;
  /** Por defecto, un setInterval de 1 s solo con el reloj del sistema; los tests lo inyectan. */
  heartbeat?: Heartbeat;
  pauseMs?: number;
} = {}) {
  const source = options.source ?? systemClockSource;
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const heartbeat = options.heartbeat ?? (options.source === undefined ? intervalHeartbeat : undefined);
  let lastBeat = source.wallMs();
  let paused = false;
  const beat = () => {
    const now = source.wallMs();
    if (now - lastBeat > pauseMs) paused = true;
    lastBeat = now;
  };
  const stopHeartbeat = heartbeat?.(beat);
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
      if (heartbeat) beat();
      const decision = gate.check();
      return coldWake || paused || !decision.allowed;
    },
    stop(): void { stopHeartbeat?.(); },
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
      paused = false;
    },
  };
}
