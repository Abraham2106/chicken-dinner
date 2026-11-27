// Lógica pura de transacciones, común a todos los adapters. Un adapter solo debe
// ofrecer lectura de claves, un contador de versionstamps y escritura en lote dentro
// de su transacción; runAtomic decide si los checks pasan y qué escribir.

import { bytesToHex } from './bytes.ts';
import { KvError } from './errors.ts';
import { decodeValue, encodeValue } from './value.ts';
import type { AtomicResult, Versionstamp } from './types.ts';

export const U64_MODULUS = 1n << 64n;

// Entrada tal como la guarda un adapter: valor ya codificado, versionstamp y expiración absoluta.
export interface RawEntry {
  readonly value: Uint8Array;
  readonly versionstamp: Versionstamp;
  readonly expiresAt: number | null;
}

export interface CheckSpec {
  readonly key: Uint8Array;
  readonly versionstamp: Versionstamp | null;
}

export type MutationSpec =
  | { readonly type: 'set'; readonly key: Uint8Array; readonly value: Uint8Array; readonly expiresAt: number | null }
  | { readonly type: 'delete'; readonly key: Uint8Array }
  | { readonly type: 'sum' | 'min' | 'max'; readonly key: Uint8Array; readonly operand: bigint };

export interface AtomicPlan {
  readonly checks: readonly CheckSpec[];
  readonly mutations: readonly MutationSpec[];
}

// Escritura final de una clave: entry null significa borrado.
export interface WriteOp {
  readonly key: Uint8Array;
  readonly entry: RawEntry | null;
}

export type Evaluation =
  | { readonly ok: true; readonly writes: readonly WriteOp[] }
  | { readonly ok: false; readonly failedCheck: number };

// Transacción mínima que necesita runAtomic. Todas las operaciones deben ejecutarse
// dentro de la misma transacción del adapter.
export interface AtomicTx {
  read(keys: readonly Uint8Array[]): Promise<(RawEntry | null)[]>;
  nextVersionstamp(): Promise<Versionstamp>;
  write(writes: readonly WriteOp[]): Promise<void>;
}

export function formatVersionstamp(counter: bigint): Versionstamp {
  if (counter < 0n || counter >= 1n << 80n) throw new KvError('corrupt', 'versionstamp fuera de rango');
  return counter.toString(16).padStart(20, '0');
}

export function isLive(entry: RawEntry | null | undefined, now: number): entry is RawEntry {
  return entry !== null && entry !== undefined && (entry.expiresAt === null || entry.expiresAt > now);
}

export function planKeys(plan: AtomicPlan): Uint8Array[] {
  const seen = new Map<string, Uint8Array>();
  for (const check of plan.checks) seen.set(bytesToHex(check.key), check.key);
  for (const mutation of plan.mutations) seen.set(bytesToHex(mutation.key), mutation.key);
  return [...seen.values()];
}

export function wrapU64(value: bigint): bigint {
  return ((value % U64_MODULUS) + U64_MODULUS) % U64_MODULUS;
}

function decodeU64(raw: RawEntry): bigint {
  const value = decodeValue(raw.value);
  if (typeof value !== 'bigint') throw new KvError('invalid_value', 'sum/min/max sobre un valor que no es u64');
  return value;
}

// Evalúa un plan contra el estado leído. state contiene, por clave hexadecimal, la
// entrada actual (o null). No toca almacenamiento: devuelve los writes a aplicar.
export function evaluateAtomic(
  plan: AtomicPlan,
  state: ReadonlyMap<string, RawEntry | null>,
  versionstamp: Versionstamp,
  now: number,
): Evaluation {
  for (let i = 0; i < plan.checks.length; i++) {
    const check = plan.checks[i];
    if (check === undefined) continue;
    const current = state.get(bytesToHex(check.key));
    const actual = isLive(current, now) ? current.versionstamp : null;
    if (actual !== check.versionstamp) return { ok: false, failedCheck: i };
  }

  const working = new Map<string, RawEntry | null>();
  const writes = new Map<string, WriteOp>();
  const current = (hex: string): RawEntry | null => {
    if (working.has(hex)) return working.get(hex) ?? null;
    const raw = state.get(hex);
    return isLive(raw, now) ? raw : null;
  };
  const put = (hex: string, key: Uint8Array, entry: RawEntry | null): void => {
    working.set(hex, entry);
    writes.set(hex, { key, entry });
  };

  for (const mutation of plan.mutations) {
    const hex = bytesToHex(mutation.key);
    if (mutation.type === 'set') {
      put(hex, mutation.key, { value: mutation.value, versionstamp, expiresAt: mutation.expiresAt });
    } else if (mutation.type === 'delete') {
      put(hex, mutation.key, null);
    } else {
      const existing = current(hex);
      const before = existing === null ? null : decodeU64(existing);
      const operand = mutation.operand;
      let next: bigint;
      if (mutation.type === 'sum') next = wrapU64((before ?? 0n) + operand);
      else if (mutation.type === 'min') next = before === null || operand < before ? operand : before;
      else next = before === null || operand > before ? operand : before;
      put(hex, mutation.key, { value: encodeValue(next), versionstamp, expiresAt: null });
    }
  }
  return { ok: true, writes: [...writes.values()] };
}

// Ejecuta un plan completo dentro de la transacción que recibe el adapter.
// Devuelve el resultado público; el llamador es responsable de confirmar o revertir.
export async function runAtomic(plan: AtomicPlan, now: number, tx: AtomicTx): Promise<AtomicResult> {
  const keys = planKeys(plan);
  const rows = await tx.read(keys);
  const state = new Map<string, RawEntry | null>();
  keys.forEach((key, i) => state.set(bytesToHex(key), rows[i] ?? null));
  const versionstamp = await tx.nextVersionstamp();
  const outcome = evaluateAtomic(plan, state, versionstamp, now);
  if (!outcome.ok) return { ok: false, versionstamp: null, failedCheck: outcome.failedCheck };
  await tx.write(outcome.writes);
  return { ok: true, versionstamp };
}
