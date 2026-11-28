// Presupuestos: límites de llamadas, tokens y USD por ventana (minuto, hora, día o corrida)
// con contabilidad por sujeto (global, usuario, agente o tool). Cada consumo pasa por dos
// fases: reserve() descuenta el estimado como "retenido"; settle() lo convierte en
// "consumido" con el costo real y libera la retención; cancel() libera sin cobrar. Las
// retenciones que vencen por TTL se liberan en sweep(). El almacenamiento es inyectable:
// CounterStore.transact debe ser atómico (en memoria basta con que sea síncrono).

import type { Cost, Subject } from './types.ts';
import { expectEnum, expectNumber, expectRecord, expectString, fail, rejectUnknownKeys } from './validate.ts';

export const BUDGET_SCOPES = ['global', 'user', 'agent', 'tool'] as const;
export const BUDGET_WINDOWS = ['minute', 'hour', 'day', 'run'] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];
export type BudgetWindow = (typeof BUDGET_WINDOWS)[number];
export type BudgetDimension = 'calls' | 'tokens' | 'usd';

const DIMENSIONS: readonly BudgetDimension[] = ['calls', 'tokens', 'usd'];

export interface BudgetLimit {
  calls?: number;
  tokens?: number;
  usd?: number;
}

export interface BudgetRule {
  id: string;
  scope: BudgetScope;
  window: BudgetWindow;
  limit: BudgetLimit;
}

export interface Usage {
  calls: number;
  tokens: number;
  usd: number;
}

export interface Counter {
  committed: Usage;
  held: Usage;
}

export interface TransactResult<T> {
  // Contadores nuevos (misma longitud que keys) o null para no escribir nada.
  next: Counter[] | null;
  result: T;
}

export interface CounterStore {
  transact<T>(keys: readonly string[], fn: (current: readonly Counter[]) => TransactResult<T>): Promise<T>;
  loadReservations?(): Promise<Reservation[]>;
  saveReservation?(reservation: Reservation): Promise<void>;
  deleteReservation?(id: string): Promise<void>;
}

// SQLite executes each synchronous transaction without yielding to another JS task.

export type BudgetErrorCode = 'invalid_cost' | 'invalid_option' | 'unknown_reservation';

export class BudgetError extends Error {
  readonly code: BudgetErrorCode;

  constructor(code: BudgetErrorCode, message: string) {
    super(message);
    this.name = 'BudgetError';
    this.code = code;
  }
}

const WINDOW_MS: Record<Exclude<BudgetWindow, 'run'>, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};

export function roundUsd(n: number): number {
  return Math.round(n * 1e9) / 1e9;
}

export function emptyUsage(): Usage {
  return { calls: 0, tokens: 0, usd: 0 };
}

export function emptyCounter(): Counter {
  return { committed: emptyUsage(), held: emptyUsage() };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return { calls: a.calls + b.calls, tokens: a.tokens + b.tokens, usd: roundUsd(a.usd + b.usd) };
}

export function subUsage(a: Usage, b: Usage): Usage {
  return {
    calls: Math.max(0, a.calls - b.calls),
    tokens: Math.max(0, a.tokens - b.tokens),
    usd: roundUsd(Math.max(0, a.usd - b.usd)),
  };
}

// Completa un costo parcial con los valores de `base` (p. ej. liquidar sin repetir el estimado).
export function toUsage(cost: Cost, base: Usage): Usage {
  const pick = (dimension: BudgetDimension): number => {
    const value = cost[dimension] ?? base[dimension];
    if (!Number.isFinite(value) || value < 0) {
      throw new BudgetError('invalid_cost', `costo inválido en ${dimension}: ${String(value)}`);
    }
    return value;
  };
  return { calls: pick('calls'), tokens: pick('tokens'), usd: roundUsd(pick('usd')) };
}

// Clave de contador: regla + ámbito del sujeto + ventana. La corrida usa la clave del run,
// así que window "run" acumula por corrida independientemente del ámbito.
export function counterKey(rule: BudgetRule, subject: Subject, now: number): string {
  const scope = rule.scope === 'global' ? 'global' : `${rule.scope}:${subject[rule.scope] ?? 'anonymous'}`;
  const window = rule.window;
  const bucket = window === 'run'
    ? `run:${subject.run ?? 'anonymous'}`
    : `${window}:${Math.floor(now / WINDOW_MS[window])}`;
  return `${rule.id}|${scope}|${bucket}`;
}

export function createMemoryCounterStore(): CounterStore & { readonly size: number } {
  const counters = new Map<string, Counter>();
  return {
    get size(): number {
      return counters.size;
    },
    async transact<T>(keys: readonly string[], fn: (current: readonly Counter[]) => TransactResult<T>): Promise<T> {
      const current = keys.map((key) => counters.get(key) ?? emptyCounter());
      const { next, result } = fn(current);
      if (next !== null) {
        if (next.length !== keys.length) throw new BudgetError('invalid_option', 'transact: tamaño distinto de claves');
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i];
          const counter = next[i];
          if (key === undefined || counter === undefined) {
            throw new BudgetError('invalid_option', 'transact: clave o contador ausente');
          }
          counters.set(key, counter);
        }
      }
      return result;
    },
  };
}

function parseLimit(value: unknown, path: string): BudgetLimit {
  const record = expectRecord(value, path, 'invalid_budget');
  rejectUnknownKeys(record, DIMENSIONS, path, 'invalid_budget');
  const limit: BudgetLimit = {};
  for (const dimension of DIMENSIONS) {
    if (record[dimension] !== undefined) {
      limit[dimension] = expectNumber(record[dimension], `${path}.${dimension}`, 'invalid_budget', { min: 0 });
    }
  }
  if (Object.keys(limit).length === 0) fail('invalid_budget', path, 'define al menos calls, tokens o usd');
  return limit;
}

export function parseBudgetRules(value: unknown, path: string): BudgetRule[] {
  if (!Array.isArray(value)) fail('invalid_budget', path, 'se esperaba un arreglo de presupuestos');
  const ids = new Set<string>();
  return value.map((raw: unknown, index: number): BudgetRule => {
    const at = `${path}[${index}]`;
    const record = expectRecord(raw, at, 'invalid_budget');
    rejectUnknownKeys(record, ['id', 'scope', 'window', 'limit'], at, 'invalid_budget');
    const id = expectString(record.id, `${at}.id`, 'invalid_budget');
    if (ids.has(id)) fail('invalid_budget', `${at}.id`, `id de presupuesto duplicado "${id}"`);
    ids.add(id);
    return {
      id,
      scope: expectEnum(record.scope, BUDGET_SCOPES, `${at}.scope`, 'invalid_budget'),
      window: expectEnum(record.window, BUDGET_WINDOWS, `${at}.window`, 'invalid_budget'),
      limit: parseLimit(record.limit, `${at}.limit`),
    };
  });
}

export interface Reservation {
  readonly id: string;
  readonly keys: readonly string[];
  readonly amount: Usage;
  readonly expiresAt: number;
}

interface ReserveFailure {
  ok: false;
  budgetId: string;
  dimension: BudgetDimension;
  limit: number;
  current: number;
  requested: number;
}

export type ReserveResult = { ok: true; reservation: Reservation } | ReserveFailure;

export interface BudgetSnapshot {
  ruleId: string;
  key: string;
  committed: Usage;
  held: Usage;
}

export interface BudgetManagerOptions {
  rules?: readonly BudgetRule[];
  store?: CounterStore;
  now?: () => number;
  // Tiempo máximo que una reserva retiene cupo sin liquidarse. Por omisión 15 minutos.
  holdTtlMs?: number;
}

type ReserveCheck = { ok: true } | ReserveFailure;

function findExceeded(limit: BudgetLimit, counter: Counter, requested: Usage): Omit<ReserveFailure, 'ok' | 'budgetId'> | undefined {
  for (const dimension of DIMENSIONS) {
    const max = limit[dimension];
    if (max === undefined) continue;
    const current = roundUsd(counter.committed[dimension] + counter.held[dimension]);
    const amount = requested[dimension];
    if (roundUsd(current + amount) > max) return { dimension, limit: max, current, requested: amount };
  }
  return undefined;
}

export class BudgetManager {
  readonly rules: readonly BudgetRule[];
  private readonly store: CounterStore;
  private readonly now: () => number;
  private readonly holdTtlMs: number;
  private readonly holds = new Map<string, Reservation>();
  private hydrated = false;
  private hydration: Promise<void> | undefined;

  constructor(options: BudgetManagerOptions = {}) {
    this.rules = options.rules ?? [];
    this.store = options.store ?? createMemoryCounterStore();
    this.now = options.now ?? Date.now;
    this.holdTtlMs = options.holdTtlMs ?? 15 * 60_000;
    if (!(this.holdTtlMs > 0)) throw new BudgetError('invalid_option', 'holdTtlMs debe ser positivo');
  }

  // Reserva el estimado en todos los presupuestos aplicables, o falla sin retener nada.
  async reserve(subject: Subject, cost: Cost = {}): Promise<ReserveResult> {
    await this.ensureHydrated();
    const requested = toUsage(cost, { calls: 1, tokens: 0, usd: 0 });
    await this.sweep();
    const now = this.now();
    const rules = this.rules;
    const keys = rules.map((rule) => counterKey(rule, subject, now));
    const check = await this.store.transact<ReserveCheck>(keys, (current) => {
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        const counter = current[i];
        if (rule === undefined || counter === undefined) {
          throw new BudgetError('invalid_option', 'desalineación interna de contadores');
        }
        const exceeded = findExceeded(rule.limit, counter, requested);
        if (exceeded !== undefined) return { next: null, result: { ok: false, budgetId: rule.id, ...exceeded } };
      }
      const next = current.map((c) => ({ committed: c.committed, held: addUsage(c.held, requested) }));
      return { next, result: { ok: true } };
    });
    if (!check.ok) return check;
    const reservation: Reservation = {
      id: crypto.randomUUID(),
      keys,
      amount: requested,
      expiresAt: now + this.holdTtlMs,
    };
    this.holds.set(reservation.id, reservation);
    await this.store.saveReservation?.(reservation);
    return { ok: true, reservation };
  }

  // Liquida con el costo real (los campos ausentes toman el valor reservado).
  async settle(reservationId: string, actual: Cost = {}): Promise<Usage> {
    await this.ensureHydrated();
    // Se valida antes de retirar la reserva: un costo inválido no debe perder la retención.
    const hold = this.require(reservationId);
    const committed = toUsage(actual, hold.amount);
    this.holds.delete(reservationId);
    await this.apply(hold, committed);
    await this.store.deleteReservation?.(reservationId);
    return committed;
  }

  // Libera la retención sin cobrar nada.
  async cancel(reservationId: string): Promise<void> {
    await this.ensureHydrated();
    await this.apply(this.take(reservationId), undefined);
    await this.store.deleteReservation?.(reservationId);
  }

  // Libera las retenciones vencidas por TTL; devuelve cuántas liberó.
  async sweep(): Promise<number> {
    await this.ensureHydrated();
    const now = this.now();
    const due = [...this.holds.values()].filter((hold) => now >= hold.expiresAt);
    for (const hold of due) {
      this.holds.delete(hold.id);
      await this.apply(hold, undefined);
      await this.store.deleteReservation?.(hold.id);
    }
    return due.length;
  }

  get openReservations(): number {
    return this.holds.size;
  }

  async inspect(subject: Subject): Promise<BudgetSnapshot[]> {
    const now = this.now();
    const rules = this.rules;
    const keys = rules.map((rule) => counterKey(rule, subject, now));
    const copies = await this.store.transact<Counter[]>(keys, (current) => ({
      next: null,
      result: current.map((c) => ({ committed: { ...c.committed }, held: { ...c.held } })),
    }));
    return rules.map((rule, i) => {
      const key = keys[i];
      const counter = copies[i];
      if (key === undefined || counter === undefined) throw new BudgetError('invalid_option', 'inspect: desalineación');
      return { ruleId: rule.id, key, committed: counter.committed, held: counter.held };
    });
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    this.hydration ??= (async () => {
      for (const reservation of await this.store.loadReservations?.() ?? []) {
        this.holds.set(reservation.id, reservation);
      }
      this.hydrated = true;
    })();
    try { await this.hydration; } finally { this.hydration = undefined; }
  }

  private require(reservationId: string): Reservation {
    const hold = this.holds.get(reservationId);
    if (hold === undefined) {
      throw new BudgetError('unknown_reservation', `reserva desconocida, vencida o ya cerrada: ${reservationId}`);
    }
    return hold;
  }

  private take(reservationId: string): Reservation {
    const hold = this.require(reservationId);
    this.holds.delete(reservationId);
    return hold;
  }

  private async apply(hold: Reservation, committed: Usage | undefined): Promise<void> {
    await this.store.transact<void>(hold.keys, (current) => ({
      next: current.map((c) => ({
        committed: committed === undefined ? c.committed : addUsage(c.committed, committed),
        held: subUsage(c.held, hold.amount),
      })),
      result: undefined,
    }));
  }
}
