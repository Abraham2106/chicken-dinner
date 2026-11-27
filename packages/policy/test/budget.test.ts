import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BudgetError,
  BudgetManager,
  addUsage,
  counterKey,
  createMemoryCounterStore,
  emptyUsage,
  parseBudgetRules,
  roundUsd,
  subUsage,
  toUsage,
  type BudgetRule,
  type Counter,
  type CounterStore,
  type ReserveResult,
} from '../src/budget.ts';
import { PolicyError, type Subject } from '../src/types.ts';
import { createManualClock } from '../src/testing.ts';

function rule(id: string, scope: BudgetRule['scope'], window: BudgetRule['window'], limit: BudgetRule['limit']): BudgetRule {
  return { id, scope, window, limit };
}

function expectOk(result: ReserveResult): asserts result is Extract<ReserveResult, { ok: true }> {
  assert.equal(result.ok, true, JSON.stringify(result));
}

function expectDenied(result: ReserveResult): Extract<ReserveResult, { ok: false }> {
  if (result.ok) assert.fail('se esperaba una reserva rechazada');
  return result;
}

const ana: Subject = { user: 'ana', agent: 'planner', tool: 'search', run: 'run-1' };

describe('costos y aritmética de uso', () => {
  it('toUsage completa con la base y valida', () => {
    assert.deepEqual(toUsage({}, { calls: 1, tokens: 0, usd: 0 }), { calls: 1, tokens: 0, usd: 0 });
    assert.deepEqual(toUsage({ tokens: 40, usd: 0.1234567891234 }, { calls: 3, tokens: 0, usd: 0 }), {
      calls: 3,
      tokens: 40,
      usd: 0.123456789,
    });
    assert.throws(() => toUsage({ usd: -1 }, emptyUsage()), (e: unknown) => e instanceof BudgetError && e.code === 'invalid_cost');
    assert.throws(() => toUsage({ tokens: Number.NaN }, emptyUsage()), BudgetError);
    assert.throws(() => toUsage({ calls: Number.POSITIVE_INFINITY }, emptyUsage()), BudgetError);
  });

  it('addUsage y subUsage no bajan de cero y redondean USD', () => {
    assert.deepEqual(addUsage({ calls: 1, tokens: 2, usd: 0.1 }, { calls: 1, tokens: 3, usd: 0.2 }), {
      calls: 2,
      tokens: 5,
      usd: 0.3,
    });
    assert.deepEqual(subUsage({ calls: 1, tokens: 2, usd: 0.1 }, { calls: 5, tokens: 5, usd: 1 }), {
      calls: 0,
      tokens: 0,
      usd: 0,
    });
    assert.equal(roundUsd(0.1 + 0.2), 0.3);
  });
});

describe('counterKey: ventanas y ámbitos', () => {
  const now = Date.UTC(2025, 0, 1, 10, 30, 15);

  it('las ventanas minuto, hora y día cambian de clave al cruzar el límite', () => {
    const minute = rule('m', 'global', 'minute', { calls: 1 });
    const same = counterKey(minute, {}, now);
    assert.equal(counterKey(minute, {}, now + 44_000), same);
    assert.notEqual(counterKey(minute, {}, now + 60_000), same);

    const hour = rule('h', 'global', 'hour', { calls: 1 });
    assert.equal(counterKey(hour, {}, now + 29 * 60_000), counterKey(hour, {}, now));
    assert.notEqual(counterKey(hour, {}, now + 30 * 60_000), counterKey(hour, {}, now));

    const day = rule('d', 'global', 'day', { calls: 1 });
    assert.equal(counterKey(day, {}, now + 13 * 3_600_000), counterKey(day, {}, now));
    assert.notEqual(counterKey(day, {}, now + 14 * 3_600_000), counterKey(day, {}, now));
  });

  it('la ventana run se agrupa por corrida y no por tiempo', () => {
    const r = rule('run', 'global', 'run', { calls: 1 });
    assert.equal(counterKey(r, { run: 'a' }, now), counterKey(r, { run: 'a' }, now + 10 * 86_400_000));
    assert.notEqual(counterKey(r, { run: 'a' }, now), counterKey(r, { run: 'b' }, now));
  });

  it('el ámbito separa por sujeto y usa anonymous cuando falta', () => {
    const perUser = rule('u', 'user', 'day', { usd: 1 });
    assert.notEqual(counterKey(perUser, { user: 'ana' }, now), counterKey(perUser, { user: 'luis' }, now));
    assert.equal(counterKey(perUser, {}, now), counterKey(perUser, { agent: 'x' }, now));
    assert.match(counterKey(perUser, {}, now), /user:anonymous/);
    const perTool = rule('t', 'tool', 'day', { calls: 1 });
    assert.match(counterKey(perTool, { tool: 'web' }, now), /tool:web/);
    const global = rule('g', 'global', 'day', { calls: 1 });
    assert.match(counterKey(global, ana, now), /\|global\|/);
  });
});

describe('parseBudgetRules', () => {
  it('acepta reglas válidas', () => {
    const rules = parseBudgetRules([
      { id: 'a', scope: 'user', window: 'day', limit: { usd: 5, tokens: 1000, calls: 10 } },
      { id: 'b', scope: 'global', window: 'run', limit: { calls: 3 } },
    ], '$.budgets');
    assert.equal(rules.length, 2);
    assert.deepEqual(rules[1]?.limit, { calls: 3 });
  });

  it('rechaza formas inválidas con su ruta', () => {
    const bad = (value: unknown, path: string): void => {
      assert.throws(() => parseBudgetRules(value, '$.budgets'), (e: unknown) => e instanceof PolicyError && e.path === path);
    };
    bad({}, '$.budgets');
    bad([null], '$.budgets[0]');
    bad([{ id: 'a', scope: 'user', window: 'day', limit: { usd: 1 }, extra: 1 }], '$.budgets[0].extra');
    bad([{ id: 'a', scope: 'user', window: 'week', limit: { usd: 1 } }], '$.budgets[0].window');
    bad([{ id: 'a', scope: 'user', window: 'day', limit: {} }], '$.budgets[0].limit');
    bad([{ id: 'a', scope: 'user', window: 'day', limit: { usd: -1 } }], '$.budgets[0].limit.usd');
    bad([{ id: 'a', scope: 'user', window: 'day', limit: { euros: 1 } }], '$.budgets[0].limit.euros');
    bad([
      { id: 'a', scope: 'user', window: 'day', limit: { usd: 1 } },
      { id: 'a', scope: 'user', window: 'day', limit: { usd: 2 } },
    ], '$.budgets[1].id');
  });
});

describe('BudgetManager: límites y reservas', () => {
  it('sin presupuestos todo se reserva con una llamada', async () => {
    const m = new BudgetManager();
    const result = await m.reserve({});
    expectOk(result);
    assert.deepEqual(result.reservation.amount, { calls: 1, tokens: 0, usd: 0 });
  });

  it('limita llamadas: la tercera de dos se rechaza y no retiene nada', async () => {
    const m = new BudgetManager({ rules: [rule('c', 'global', 'day', { calls: 2 })], now: () => 0 });
    expectOk(await m.reserve({}));
    expectOk(await m.reserve({}));
    const denied = expectDenied(await m.reserve({}));
    assert.equal(denied.budgetId, 'c');
    assert.equal(denied.dimension, 'calls');
    assert.equal(denied.limit, 2);
    assert.equal(denied.current, 2);
    assert.equal(denied.requested, 1);
    const [snap] = await m.inspect({});
    assert.deepEqual(snap?.held, { calls: 2, tokens: 0, usd: 0 });
  });

  it('limita tokens y USD con redondeo exacto', async () => {
    const m = new BudgetManager({
      rules: [rule('t', 'global', 'day', { tokens: 100 }), rule('u', 'global', 'day', { usd: 0.3 })],
      now: () => 0,
    });
    expectOk(await m.reserve({}, { tokens: 60, usd: 0.1 }));
    const deniedTokens = expectDenied(await m.reserve({}, { tokens: 41, usd: 0 }));
    assert.equal(deniedTokens.budgetId, 't');
    assert.equal(deniedTokens.dimension, 'tokens');
    expectOk(await m.reserve({}, { tokens: 40, usd: 0.2 }));
    const deniedUsd = expectDenied(await m.reserve({}, { tokens: 0, usd: 0.01 }));
    assert.equal(deniedUsd.budgetId, 'u');
    assert.equal(deniedUsd.dimension, 'usd');
  });

  it('si falla una regla no retiene nada en las demás (atomicidad)', async () => {
    const m = new BudgetManager({
      rules: [rule('ok', 'global', 'day', { calls: 10 }), rule('strict', 'global', 'day', { calls: 0 })],
      now: () => 0,
    });
    const denied = expectDenied(await m.reserve({}));
    assert.equal(denied.budgetId, 'strict');
    const snaps = await m.inspect({});
    assert.deepEqual(snaps.map((s) => s.held.calls), [0, 0]);
  });

  it('settle con el costo real: libera la diferencia o cobra el exceso', async () => {
    const m = new BudgetManager({ rules: [rule('usd', 'global', 'day', { usd: 1 })], now: () => 0 });
    const first = await m.reserve({}, { usd: 0.8 });
    expectOk(first);
    const committed = await m.settle(first.reservation.id, { usd: 0.25 });
    assert.equal(committed.usd, 0.25);
    const [afterLower] = await m.inspect({});
    assert.deepEqual(afterLower?.committed, { calls: 1, tokens: 0, usd: 0.25 });
    assert.equal(afterLower?.held.usd, 0);

    const second = await m.reserve({}, { usd: 0.5 });
    expectOk(second);
    await m.settle(second.reservation.id, { usd: 0.9 });
    const [afterHigher] = await m.inspect({});
    assert.equal(afterHigher?.committed.usd, 1.15);
    expectDenied(await m.reserve({}, { usd: 0.01 }));
  });

  it('settle sin argumentos cobra exactamente lo reservado', async () => {
    const m = new BudgetManager({ rules: [rule('t', 'global', 'day', { tokens: 1000 })], now: () => 0 });
    const r = await m.reserve({}, { tokens: 300 });
    expectOk(r);
    const paid = await m.settle(r.reservation.id);
    assert.deepEqual(paid, { calls: 1, tokens: 300, usd: 0 });
  });

  it('cancel libera la retención sin cobrar', async () => {
    const m = new BudgetManager({ rules: [rule('c', 'global', 'day', { calls: 1 })], now: () => 0 });
    const r = await m.reserve({});
    expectOk(r);
    expectDenied(await m.reserve({}));
    await m.cancel(r.reservation.id);
    const [snap] = await m.inspect({});
    assert.deepEqual(snap?.committed, { calls: 0, tokens: 0, usd: 0 });
    expectOk(await m.reserve({}));
  });

  it('una reserva no puede cerrarse dos veces ni se conoce tras cerrarse', async () => {
    const m = new BudgetManager();
    const r = await m.reserve({});
    expectOk(r);
    await m.settle(r.reservation.id);
    await assert.rejects(m.settle(r.reservation.id), (e: unknown) => e instanceof BudgetError && e.code === 'unknown_reservation');
    await assert.rejects(m.cancel('no-existe'), (e: unknown) => e instanceof BudgetError && e.code === 'unknown_reservation');
    assert.equal(m.openReservations, 0);
  });

  it('settle con costo negativo se rechaza y la reserva sigue abierta', async () => {
    const m = new BudgetManager();
    const r = await m.reserve({});
    expectOk(r);
    await assert.rejects(m.settle(r.reservation.id, { usd: -2 }), (e: unknown) => e instanceof BudgetError && e.code === 'invalid_cost');
    assert.equal(m.openReservations, 1);
    await m.settle(r.reservation.id, { usd: 0 });
    assert.equal(m.openReservations, 0);
  });

  it('reserve con costo inválido lanza BudgetError', async () => {
    const m = new BudgetManager();
    await assert.rejects(m.reserve({}, { tokens: -5 }), (e: unknown) => e instanceof BudgetError && e.code === 'invalid_cost');
  });

  it('opciones inválidas: holdTtlMs no positivo', () => {
    assert.throws(() => new BudgetManager({ holdTtlMs: 0 }), (e: unknown) => e instanceof BudgetError && e.code === 'invalid_option');
  });
});

describe('BudgetManager: ámbitos, ventanas y corridas', () => {
  it('cada usuario tiene su propio cupo diario', async () => {
    const m = new BudgetManager({ rules: [rule('per-user', 'user', 'day', { calls: 1 })], now: () => 0 });
    expectOk(await m.reserve({ user: 'ana' }));
    expectDenied(await m.reserve({ user: 'ana' }));
    expectOk(await m.reserve({ user: 'luis' }));
  });

  it('una acción sin sujeto comparte el cupo "anonymous"', async () => {
    const m = new BudgetManager({ rules: [rule('per-agent', 'agent', 'day', { calls: 1 })], now: () => 0 });
    expectOk(await m.reserve({}));
    expectDenied(await m.reserve({ user: 'otro' }));
  });

  it('la ventana minuto se reinicia con el reloj', async () => {
    const clock = createManualClock(0);
    const m = new BudgetManager({ rules: [rule('m', 'global', 'minute', { calls: 1 })], now: clock.now });
    expectOk(await m.reserve({}));
    expectDenied(await m.reserve({}));
    clock.advance(59_999);
    expectDenied(await m.reserve({}));
    clock.advance(1);
    expectOk(await m.reserve({}));
  });

  it('la ventana run acumula por corrida', async () => {
    const m = new BudgetManager({ rules: [rule('r', 'global', 'run', { calls: 2 })], now: () => 0 });
    expectOk(await m.reserve({ run: 'a' }));
    expectOk(await m.reserve({ run: 'a' }));
    expectDenied(await m.reserve({ run: 'a' }));
    expectOk(await m.reserve({ run: 'b' }));
  });

  it('inspect expone consumo y retención por regla', async () => {
    const m = new BudgetManager({
      rules: [rule('d', 'user', 'day', { usd: 10 }), rule('g', 'global', 'run', { calls: 9 })],
      now: () => 0,
    });
    const r = await m.reserve(ana, { usd: 2 });
    expectOk(r);
    const snaps = await m.inspect(ana);
    assert.deepEqual(snaps.map((s) => s.ruleId), ['d', 'g']);
    assert.deepEqual(snaps[0]?.held, { calls: 1, tokens: 0, usd: 2 });
    assert.deepEqual(snaps[1]?.held, { calls: 1, tokens: 0, usd: 2 });
    await m.settle(r.reservation.id, { usd: 1 });
    const after = await m.inspect(ana);
    assert.deepEqual(after[0]?.committed, { calls: 1, tokens: 0, usd: 1 });
    assert.deepEqual(after[0]?.held, { calls: 0, tokens: 0, usd: 0 });
  });

  it('reservas concurrentes no sobrepasan el límite', async () => {
    const m = new BudgetManager({ rules: [rule('c', 'global', 'day', { calls: 5 })], now: () => 0 });
    const results = await Promise.all(Array.from({ length: 12 }, () => m.reserve({})));
    assert.equal(results.filter((r) => r.ok).length, 5);
  });
});

describe('BudgetManager: TTL de retenciones', () => {
  it('sweep libera retenciones vencidas y la liquidación tardía falla', async () => {
    const clock = createManualClock(0);
    const m = new BudgetManager({
      rules: [rule('c', 'global', 'run', { calls: 1 })],
      now: clock.now,
      holdTtlMs: 1000,
    });
    const r = await m.reserve({ run: 'x' });
    expectOk(r);
    clock.advance(999);
    assert.equal(await m.sweep(), 0);
    clock.advance(1);
    assert.equal(await m.sweep(), 1);
    assert.equal(m.openReservations, 0);
    await assert.rejects(m.settle(r.reservation.id), (e: unknown) => e instanceof BudgetError && e.code === 'unknown_reservation');
    const [snap] = await m.inspect({ run: 'x' });
    assert.deepEqual(snap?.held, { calls: 0, tokens: 0, usd: 0 });
  });

  it('reserve limpia vencidas antes de decidir, así un límite no queda bloqueado para siempre', async () => {
    const clock = createManualClock(0);
    const m = new BudgetManager({
      rules: [rule('c', 'global', 'run', { calls: 1 })],
      now: clock.now,
      holdTtlMs: 500,
    });
    expectOk(await m.reserve({ run: 'x' }));
    expectDenied(await m.reserve({ run: 'x' }));
    clock.advance(500);
    expectOk(await m.reserve({ run: 'x' }));
  });
});

describe('almacenamiento inyectable', () => {
  it('usa el CounterStore que se le pasa', async () => {
    const inner = createMemoryCounterStore();
    const calls: number[] = [];
    const spy: CounterStore = {
      transact(keys, fn) {
        calls.push(keys.length);
        return inner.transact(keys, fn);
      },
    };
    const m = new BudgetManager({ rules: [rule('c', 'global', 'day', { calls: 3 })], store: spy, now: () => 0 });
    expectOk(await m.reserve({}));
    assert.deepEqual(calls, [1], 'reserve debe hacer una única transacción sobre el store');
  });

  it('un store externo que falla propaga el error sin dejar contadores a medias', async () => {
    const failing: CounterStore = {
      async transact(): Promise<never> {
        throw new Error('disco lleno');
      },
    };
    const m = new BudgetManager({ rules: [rule('c', 'global', 'day', { calls: 3 })], store: failing, now: () => 0 });
    await assert.rejects(m.reserve({}), /disco lleno/);
    assert.equal(m.openReservations, 0);
  });

  it('el store en memoria cuenta sus claves', async () => {
    const store = createMemoryCounterStore();
    const m = new BudgetManager({ rules: [rule('c', 'user', 'day', { calls: 9 })], store, now: () => 0 });
    await m.reserve({ user: 'a' });
    await m.reserve({ user: 'b' });
    assert.equal(store.size, 2);
  });

  it('transact detecta desalineación entre claves y contadores', async () => {
    const store = createMemoryCounterStore();
    const empty = (): Counter => ({ committed: emptyUsage(), held: emptyUsage() });
    await assert.rejects(
      store.transact(['a', 'b'], () => ({ next: [empty()], result: null })),
      (e: unknown) => e instanceof BudgetError && e.code === 'invalid_option',
    );
  });
});
