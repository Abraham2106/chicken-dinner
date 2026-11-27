// Adapter de memoria y utilidades de prueba. Exportado como "@chicken-dinner/kv/testing".
// Es un fake fiel: mismas transacciones (runAtomic), mismas expiraciones y mismo orden
// de claves que el resto de adapters, pero sin I/O.

import { bytesToHex, compareBytes } from './bytes.ts';
import type { KvDriver, DriverFeatures, ScanRange, ScanRow } from './driver.ts';
import { createKvStore, type KvStoreOptions } from './store.ts';
import { formatVersionstamp, runAtomic, type AtomicPlan, type AtomicTx, type RawEntry, type WriteOp } from './engine.ts';
import type { AtomicResult, KvStore, Versionstamp } from './types.ts';

export interface ManualClock {
  now(): number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

export class MemoryDriver implements KvDriver {
  readonly name = 'memory';
  readonly features: DriverFeatures = { atomic: 'serializable', reverse: true };
  private readonly rows = new Map<string, { key: Uint8Array; entry: RawEntry }>();
  private counter = 0n;
  private chain: Promise<unknown> = Promise.resolve();

  // Número de claves almacenadas, incluidas las expiradas que aún no se han tocado.
  get size(): number {
    return this.rows.size;
  }

  async read(keys: readonly Uint8Array[]): Promise<(RawEntry | null)[]> {
    return keys.map((key) => this.rows.get(bytesToHex(key))?.entry ?? null);
  }

  async scan(range: ScanRange, options: { reverse: boolean; limit: number }): Promise<ScanRow[]> {
    const inRange = [...this.rows.values()]
      .filter((row) => compareBytes(row.key, range.start) >= 0 && compareBytes(row.key, range.end) < 0)
      .sort((a, b) => compareBytes(a.key, b.key));
    if (options.reverse) inRange.reverse();
    return inRange.slice(0, options.limit).map((row) => ({ key: row.key, entry: row.entry }));
  }

  async put(key: Uint8Array, value: Uint8Array, expiresAt: number | null): Promise<Versionstamp> {
    return this.exclusive(() => {
      const versionstamp = this.nextVersionstamp();
      this.apply([{ key, entry: { value, versionstamp, expiresAt } }]);
      return versionstamp;
    });
  }

  async remove(key: Uint8Array): Promise<void> {
    await this.exclusive(() => this.apply([{ key, entry: null }]));
  }

  async atomic(plan: AtomicPlan, now: number): Promise<AtomicResult> {
    // Las transacciones se serializan: runAtomic tiene esperas internas y, sin cola,
    // dos atómicas podrían leer el mismo estado y perder una escritura.
    return this.exclusive(() => {
      const tx: AtomicTx = {
        read: async (keys) => keys.map((key) => this.rows.get(bytesToHex(key))?.entry ?? null),
        nextVersionstamp: async () => this.nextVersionstamp(),
        write: async (writes) => this.apply(writes),
      };
      return runAtomic(plan, now, tx);
    });
  }

  async close(): Promise<void> {
    await this.chain.catch(() => undefined);
  }

  private nextVersionstamp(): Versionstamp {
    this.counter += 1n;
    return formatVersionstamp(this.counter);
  }

  private exclusive<T>(task: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(() => task());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private apply(writes: readonly WriteOp[]): void {
    for (const write of writes) {
      const hex = bytesToHex(write.key);
      if (write.entry === null) this.rows.delete(hex);
      else this.rows.set(hex, { key: write.key, entry: write.entry });
    }
  }
}

export interface MemoryKv {
  readonly store: KvStore;
  readonly driver: MemoryDriver;
  readonly clock: ManualClock;
}

// Crea un KV en memoria con reloj manual. El reloj avanza solo con clock.advance().
export function createMemoryKv(options: { start?: number } = {}): MemoryKv {
  const clock = createManualClock(options.start);
  const driver = new MemoryDriver();
  const storeOptions: KvStoreOptions = { clock: clock.now };
  return { store: createKvStore(driver, storeOptions), driver, clock };
}
