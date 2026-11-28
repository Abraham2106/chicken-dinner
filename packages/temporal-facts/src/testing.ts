// Utilidades de prueba: reloj manual determinista y store falso real (no un
// stub: usa el mismo motor con almacenamiento en memoria).

import { createFactStore } from './store.ts';
import { createMemoryStorage } from './storage.ts';
import type { Clock, FactStorage, FactStore, StoredState } from './types.ts';

export interface ManualClock extends Clock {
  (): string;
  advance(ms: number): void;
  set(iso: string): void;
}

export function createManualClock(startIso = '2026-11-27T00:00:00.000Z'): ManualClock {
  let current = Date.parse(startIso);
  if (Number.isNaN(current) || new Date(current).toISOString() !== startIso) {
    throw new RangeError('La fecha inicial del reloj debe ser ISO 8601 UTC con milisegundos');
  }

  const now = (): string => new Date(current).toISOString();
  const clock = now as ManualClock;
  clock.now = now;
  clock.advance = (ms: number): void => {
    if (!Number.isFinite(ms)) throw new RangeError('El avance debe ser un número finito');
    current += ms;
  };
  clock.set = (iso: string): void => {
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed) || new Date(parsed).toISOString() !== iso) {
      throw new RangeError('La fecha del reloj debe ser ISO 8601 UTC con milisegundos');
    }
    current = parsed;
  };
  return clock;
}

export interface FakeFactStoreOptions {
  readonly startIso?: string;
  readonly initial?: StoredState;
  readonly idGenerator?: () => string;
}

export interface FakeFactStore {
  readonly store: FactStore;
  readonly clock: ManualClock;
  readonly storage: FactStorage;
}

export function createFakeFactStore(options: FakeFactStoreOptions = {}): FakeFactStore {
  const clock = createManualClock(options.startIso);
  const storage = createMemoryStorage(options.initial);
  const store = createFactStore({
    storage,
    clock,
    ...(options.idGenerator === undefined ? {} : { idGenerator: options.idGenerator }),
  });
  return { store, clock, storage };
}

export { createMemoryStorage } from './storage.ts';
