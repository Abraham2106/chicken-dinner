// Fakes deterministas para tests: reloj manual, sonda de caché con muestras
// explícitas y registrador de alertas. Ninguno finge una medición: la sonda
// devuelve null cuando no hay muestra cargada.

import { assertCacheMeasurement } from './cache.ts';
import type { AlertSink, CacheMeasurement, CacheProbe, CacheProbeInput, Clock, WindowAlert } from './types.ts';
import { requireIso } from './validate.ts';

export interface ManualClock extends Clock {
  now(): string;
  advance(ms: number): void;
  set(iso: string): void;
}

export function createManualClock(startIso = '2026-11-27T00:00:00.000Z'): ManualClock {
  let current = Date.parse(requireIso(startIso, 'startIso'));
  return {
    now(): string {
      return new Date(current).toISOString();
    },
    advance(ms: number): void {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) {
        throw new RangeError('El avance debe ser un número finito');
      }
      current += ms;
    },
    set(iso: string): void {
      const parsed = Date.parse(requireIso(iso, 'iso'));
      current = parsed;
    },
  };
}

export interface FakeCacheProbe extends CacheProbe {
  readonly inputs: readonly CacheProbeInput[];
  readonly pending: number;
  enqueue(measurement: CacheMeasurement): void;
}

/**
 * Sonda falsa con muestras reales cargadas por el test. Cada `measure`
 * consume una; sin muestras devuelve null para que el medidor registre
 * "sin medir" en vez de estimar caché.
 */
export function createFakeCacheProbe(measurements: readonly CacheMeasurement[] = []): FakeCacheProbe {
  const queue: CacheMeasurement[] = [];
  const inputs: CacheProbeInput[] = [];
  const probe: FakeCacheProbe = {
    name: 'fake-cache-probe',
    get pending(): number {
      return queue.length;
    },
    inputs,
    enqueue(measurement: CacheMeasurement): void {
      queue.push(assertCacheMeasurement(measurement, 'measurement'));
    },
    measure(input: CacheProbeInput): CacheMeasurement | null {
      inputs.push({ ...input });
      return queue.shift() ?? null;
    },
  };
  for (const measurement of measurements) probe.enqueue(measurement);
  return probe;
}

export interface AlertRecorder extends AlertSink {
  readonly alerts: readonly WindowAlert[];
}

export function createAlertRecorder(): AlertRecorder {
  const alerts: WindowAlert[] = [];
  return {
    alerts,
    emit(alert: WindowAlert): void {
      alerts.push({ ...alert });
    },
  };
}
