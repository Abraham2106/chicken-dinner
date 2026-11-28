import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isContextMeterError } from '../src/errors.ts';
import {
  assertPrice,
  calculateCost,
  computeCost,
  createStaticPriceTable,
  roundUsd,
} from '../src/pricing.ts';
import type { PricedModel, PricePerMillion, UsageRecord } from '../src/types.ts';

const PRICE: PricePerMillion = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const WHEN = '2026-11-27T00:00:00.000Z';

function record(over: Partial<UsageRecord> = {}): UsageRecord {
  const tokens = over.tokens ?? { input: 1_000, output: 500, cacheRead: 200, cacheWrite: 100 };
  return {
    id: 'rec-1',
    runId: 'run-1',
    provider: 'anthropic',
    model: 'claude',
    tool: null,
    at: WHEN,
    tokens,
    totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
    cache: { measured: true, source: 'provider', at: WHEN },
    ...over,
  };
}

test('assertPrice valida los cuatro precios por millón', () => {
  assert.deepEqual(assertPrice(PRICE), PRICE);
  for (const bad of [null, [], { ...PRICE, input: -1 }, { ...PRICE, output: Number.NaN }]) {
    assert.throws(
      () => assertPrice(bad),
      (error: unknown) => isContextMeterError(error, 'invalid_price'),
    );
  }
});

test('calculateCost aplica la fórmula USD por millón a las cuatro clases', () => {
  const tokens = { input: 1_000_000, output: 500_000, cacheRead: 200_000, cacheWrite: 100_000 };
  assert.equal(calculateCost(tokens, PRICE), 10.935);
  assert.equal(calculateCost({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, PRICE), 0);
  assert.throws(
    () => calculateCost(tokens, { ...PRICE, cacheRead: Number.POSITIVE_INFINITY }),
    (error: unknown) => isContextMeterError(error, 'invalid_price'),
  );
});

test('roundUsd redondea a nueve decimales y rechaza montos no finitos', () => {
  assert.equal(roundUsd(1 / 3), 0.333333333);
  assert.throws(
    () => roundUsd(Number.NaN),
    (error: unknown) => isContextMeterError(error, 'invalid_price'),
  );
});

test('createStaticPriceTable respeta la precedencia de comodines', () => {
  const exact: PricePerMillion = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };
  const provider: PricePerMillion = { input: 2, output: 2, cacheRead: 2, cacheWrite: 2 };
  const model: PricePerMillion = { input: 4, output: 4, cacheRead: 4, cacheWrite: 4 };
  const global: PricePerMillion = { input: 8, output: 8, cacheRead: 8, cacheWrite: 8 };
  const entries: PricedModel[] = [
    { provider: '*', model: '*', price: global },
    { provider: '*', model: 'gpt', price: model },
    { provider: 'openai', model: '*', price: provider },
    { provider: 'openai', model: 'gpt', price: exact },
  ];
  const table = createStaticPriceTable(entries);
  assert.deepEqual(table.lookup({ provider: 'openai', model: 'gpt' }), exact);
  assert.deepEqual(table.lookup({ provider: 'openai', model: 'otro' }), provider);
  assert.deepEqual(table.lookup({ provider: 'otro', model: 'gpt' }), model);
  assert.deepEqual(table.lookup({ provider: 'otro', model: 'otro' }), global);
});

test('createStaticPriceTable devuelve copias y rechaza duplicados', () => {
  const table = createStaticPriceTable([{ provider: 'p', model: 'm', price: PRICE }]);
  const found = table.lookup({ provider: 'p', model: 'm' });
  assert.ok(found);
  (found as { input: number }).input = 999;
  assert.equal(table.lookup({ provider: 'p', model: 'm' })?.input, 3);
  assert.equal(table.lookup({ provider: 'p', model: 'desconocido' }), null);
  assert.throws(
    () => createStaticPriceTable([
      { provider: 'p', model: 'm', price: PRICE },
      { provider: 'p', model: 'm', price: PRICE },
    ]),
    (error: unknown) => isContextMeterError(error, 'invalid_price'),
  );
});

test('computeCost agrupa por corrida, proveedor, modelo y tool', () => {
  const table = createStaticPriceTable([
    { provider: 'anthropic', model: 'claude', price: PRICE },
    { provider: 'ollama', model: 'local', price: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } },
  ]);
  const records = [
    record({ id: '1', runId: 'b', tool: 'buscar' }),
    record({ id: '2', runId: 'a', tool: 'buscar' }),
    record({
      id: '3',
      runId: 'a',
      provider: 'ollama',
      model: 'local',
      tool: null,
      tokens: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
      totalTokens: 1_000_000,
    }),
  ];
  const cost = computeCost(records, table);
  assert.equal(cost.currency, 'USD');
  assert.equal(cost.usd, 1.02187);
  assert.deepEqual(cost.byRun.map((row) => row.key), ['a', 'b']);
  assert.equal(cost.byRun[0]?.operations, 2);
  assert.deepEqual(cost.byModel.map((row) => row.key), ['anthropic/claude', 'ollama/local']);
  assert.deepEqual(cost.byTool.map((row) => row.key), ['(sin tool)', 'buscar']);
  assert.equal(cost.byTool[1]?.usd, 0.02187);
});

test('computeCost falla con error tipado si no hay precio o la tabla es inválida', () => {
  const empty = createStaticPriceTable([]);
  assert.throws(
    () => computeCost([record()], empty),
    (error: unknown) => isContextMeterError(error, 'missing_price'),
  );
  assert.throws(
    () => computeCost([record()], null as unknown as ReturnType<typeof createStaticPriceTable>),
    (error: unknown) => isContextMeterError(error, 'invalid_price'),
  );
});
