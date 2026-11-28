// Utilidades de prueba sin I/O: reloj manual determinista y storage en memoria.

export interface ManualClock {
  (): string;
  now(): string;
  advance(ms: number): void;
  set(iso: string): void;
}

export function createManualClock(startIso = '2026-11-27T00:00:00.000Z'): ManualClock {
  let current = Date.parse(startIso);
  if (Number.isNaN(current)) throw new RangeError('La fecha inicial del reloj no es válida');

  const now = (): string => new Date(current).toISOString();
  // También es invocable directamente para encajar en puertos que esperan un `() => string`.
  const clock = now as ManualClock;
  clock.now = now;
  clock.advance = (ms: number): void => {
    if (!Number.isFinite(ms)) throw new RangeError('El avance debe ser un número finito');
    current += ms;
  };
  clock.set = (iso: string): void => {
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new RangeError('La fecha del reloj no es válida');
    current = parsed;
  };

  return clock;
}

export { createMemoryStorage } from './storage.ts';
