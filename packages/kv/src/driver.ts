// Puerto de bajo nivel que implementa cada adapter. Trabaja con claves y valores en
// bytes; createKvStore (store.ts) pone encima la API tipada, cursores, watch y colas.

import type { AtomicPlan, RawEntry } from './engine.ts';
import type { AtomicResult, Versionstamp } from './types.ts';

export interface DriverFeatures {
  // serializable: checks y mutaciones atómicos y aislados.
  // best-effort: atómicos sin aislamiento frente a escritores concurrentes.
  // none: el adapter no ofrece transacciones (las operaciones atómicas lanzan unsupported).
  readonly atomic: 'serializable' | 'best-effort' | 'none';
  readonly reverse: boolean;
}

export interface ScanRange {
  // Rango de bytes semiabierto [start, end).
  readonly start: Uint8Array;
  readonly end: Uint8Array;
}

export interface ScanRow {
  readonly key: Uint8Array;
  readonly entry: RawEntry;
}

export interface KvDriver {
  readonly name: string;
  readonly features: DriverFeatures;
  // Devuelve una posición por clave, en el mismo orden. Puede incluir entradas expiradas.
  read(keys: readonly Uint8Array[]): Promise<(RawEntry | null)[]>;
  // Filas ordenadas por clave (descendente si reverse). Puede incluir entradas expiradas.
  scan(range: ScanRange, options: { reverse: boolean; limit: number }): Promise<ScanRow[]>;
  put(key: Uint8Array, value: Uint8Array, expiresAt: number | null, now: number): Promise<Versionstamp>;
  remove(key: Uint8Array): Promise<void>;
  atomic(plan: AtomicPlan, now: number): Promise<AtomicResult>;
  close(): Promise<void>;
}
