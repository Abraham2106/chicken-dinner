// Detección de "dormí y desperté" dentro de un Sprite.
// Fuentes: https://docs.fly.io/sprites/concepts/lifecycle.md (active → warm → cold;
// el disco persiste, la memoria y las conexiones no) y
// https://community.fly.io/t/freezing-running-agents-on-sprites-with-criu-7-things-the-docs-dont-mention/29179
// (boot_id sobrevive a un restore, hay que emparejarlo con el inicio de PID 1;
// los timers cuentan tiempo despierto y CLOCK_MONOTONIC no viaja entre Sprites).
// El reloj de pared y el monotónico se muestrean juntos: si el primero avanza
// mucho más que el segundo, el proceso estuvo congelado.

import { readFileSync } from 'node:fs';
import { RuntimeError } from './errors.ts';

export interface ClockSnapshot {
  readonly wallMs: number;
  readonly monotonicNs: bigint;
  readonly bootId: string;
  readonly pid1StartTicks: bigint;
}

export interface ClockSource {
  wallMs(): number;
  monotonicNs(): bigint;
  bootId(): string;
  pid1StartTicks(): bigint;
}

export type SleepReason = 'clock_travel' | 'boot_identity' | 'both';

export interface SleepEvidence {
  readonly wallDeltaMs: number;
  readonly monotonicDeltaMs: number;
  readonly wallAheadMs: number;
  readonly bootIdChanged: boolean;
  readonly pid1StartChanged: boolean;
  readonly reason: SleepReason;
}

function readBootId(): string {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    return '';
  }
}

function readPid1StartTicks(): bigint {
  try {
    const stat = readFileSync('/proc/1/stat', 'utf8');
    const close = stat.lastIndexOf(')');
    if (close < 0) return 0n;
    const fields = stat.slice(close + 1).trim().split(/\s+/);
    const starttime = fields[19];
    if (starttime === undefined) return 0n;
    return BigInt(starttime);
  } catch {
    return 0n;
  }
}

// Fuente real. En plataformas sin /proc, bootId y pid1StartTicks quedan vacíos:
// la detección sigue funcionando por comparación de relojes, pero se pierde la
// señal de identidad de arranque (documentado en el README).
export const systemClockSource: ClockSource = {
  wallMs: () => Date.now(),
  monotonicNs: () => process.hrtime.bigint(),
  bootId: readBootId,
  pid1StartTicks: readPid1StartTicks,
};

export function sampleClock(source: ClockSource = systemClockSource): ClockSnapshot {
  const wallMs = source.wallMs();
  const monotonicNs = source.monotonicNs();
  const bootId = source.bootId();
  const pid1StartTicks = source.pid1StartTicks();
  if (!Number.isFinite(wallMs)) {
    throw new RuntimeError('invalid_argument', 'wallMs del reloj no es finito');
  }
  return { wallMs, monotonicNs, bootId, pid1StartTicks };
}

export const DEFAULT_SLEEP_THRESHOLD_MS = 2_000;

// Compara dos muestras. Devuelve null cuando no hay señal de suspensión.
// La primera muestra es solo la línea base: no puede saber si hubo sueño previo.
export function compareSnapshots(
  before: ClockSnapshot,
  after: ClockSnapshot,
  thresholdMs = DEFAULT_SLEEP_THRESHOLD_MS,
): SleepEvidence | null {
  if (!Number.isFinite(thresholdMs) || thresholdMs < 0) {
    throw new RuntimeError('invalid_argument', 'thresholdMs debe ser >= 0');
  }
  const wallDeltaMs = after.wallMs - before.wallMs;
  const monotonicDeltaMs = Number(after.monotonicNs - before.monotonicNs) / 1_000_000;
  const wallAheadMs = wallDeltaMs - monotonicDeltaMs;
  const clockTravel = Math.abs(wallAheadMs) >= thresholdMs;
  const bootIdChanged =
    before.bootId.length > 0 && after.bootId.length > 0 && before.bootId !== after.bootId;
  const pid1StartChanged =
    before.pid1StartTicks !== 0n && after.pid1StartTicks !== 0n && before.pid1StartTicks !== after.pid1StartTicks;
  const identityChanged = bootIdChanged || pid1StartChanged;
  if (!clockTravel && !identityChanged) return null;
  const reason: SleepReason = clockTravel && identityChanged ? 'both' : clockTravel ? 'clock_travel' : 'boot_identity';
  return { wallDeltaMs, monotonicDeltaMs, wallAheadMs, bootIdChanged, pid1StartChanged, reason };
}

export interface SleepDetectorOptions {
  readonly source?: ClockSource;
  readonly thresholdMs?: number;
}

export class SleepDetector {
  readonly source: ClockSource;
  readonly thresholdMs: number;
  private last: ClockSnapshot | null = null;

  constructor(options: SleepDetectorOptions = {}) {
    this.source = options.source ?? systemClockSource;
    this.thresholdMs = options.thresholdMs ?? DEFAULT_SLEEP_THRESHOLD_MS;
  }

  get baseline(): ClockSnapshot | null {
    return this.last;
  }

  // Toma una muestra y la compara con la anterior.
  sample(): SleepEvidence | null {
    const current = sampleClock(this.source);
    const previous = this.last;
    this.last = current;
    if (previous === null) return null;
    return compareSnapshots(previous, current, this.thresholdMs);
  }

  reset(): void {
    this.last = null;
  }
}
