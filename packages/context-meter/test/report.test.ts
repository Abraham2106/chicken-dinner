import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContextMeter } from '../src/meter.ts';
import { createStaticPriceTable } from '../src/pricing.ts';
import { buildReport, toJson, toMarkdown } from '../src/report.ts';
import { createManualClock } from '../src/testing.ts';
import type { PricePerMillion } from '../src/types.ts';

const WHEN = '2026-11-27T00:00:00.000Z';
const CHEAP: PricePerMillion = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };

async function fixture() {
  const meter = createContextMeter({ windowTokens: 100, clock: createManualClock() });
  await meter.record({
    runId: 'run-1',
    provider: 'pro|vider',
    model: 'm`1',
    tool: 'buscar',
    input: 40,
    output: 5,
    cache: { source: 'provider', reads: 5, writes: 0, at: WHEN },
  });
  return meter;
}

function inputFor(meter: ReturnType<typeof createContextMeter>, prices?: ReturnType<typeof createStaticPriceTable>) {
  return {
    snapshot: meter.snapshot(),
    window: meter.window(),
    alerts: meter.alerts(),
    generatedAt: WHEN,
    prices,
  };
}

test('buildReport resume tokens, ventana, caché, grupos y alertas', async () => {
  const meter = await fixture();
  const report = buildReport(inputFor(meter));
  assert.equal(report.schema, 1);
  assert.equal(report.generatedAt, WHEN);
  assert.equal(report.operations, 1);
  assert.equal(report.totalTokens, 50);
  assert.deepEqual(report.tokens, { input: 40, output: 5, cacheRead: 5, cacheWrite: 0 });
  assert.equal(report.window.state, 'alert');
  assert.equal(report.window.percent, 50);
  assert.equal(report.cache.coverage, 1);
  assert.equal(report.cache.hitRate, 0.1111);
  assert.equal(report.cost, null);
  assert.deepEqual(report.byRun, [{ key: 'run-1', operations: 1, tokens: 50 }]);
  assert.deepEqual(report.alerts.map((alert) => alert.runId), ['run-1']);
});

test('buildReport calcula costo solo con tabla inyectada', async () => {
  const meter = await fixture();
  const prices = createStaticPriceTable([{ provider: '*', model: '*', price: CHEAP }]);
  const report = buildReport(inputFor(meter, prices));
  assert.ok(report.cost);
  assert.equal(report.cost.usd, 0.00005);
  assert.equal(report.cost.byRun[0]?.usd, 0.00005);
  assert.deepEqual(report.byModel, [{ key: 'pro|vider/m`1', operations: 1, tokens: 50 }]);
});

test('toJson produce JSON serializable, determinista y sin secretos', async () => {
  const meter = await fixture();
  const report = buildReport(inputFor(meter));
  const json = toJson(report);
  assert.deepEqual(JSON.parse(json), report);
  assert.equal(json, toJson(buildReport(inputFor(meter))));
  assert.ok(!json.includes('Authorization'));
});

test('toMarkdown escapa texto libre y muestra umbral, alerta y costo', async () => {
  const meter = await fixture();
  const prices = createStaticPriceTable([{ provider: '*', model: '*', price: CHEAP }]);
  const markdown = toMarkdown(buildReport(inputFor(meter, prices)));
  assert.ok(markdown.startsWith('# Medidor de contexto'));
  assert.ok(markdown.includes('umbral 40.00%'));
  assert.ok(markdown.includes('ALERTA'));
  assert.ok(markdown.includes('pro\\|vider'));
  assert.ok(markdown.includes('m\\`1'));
  assert.ok(markdown.includes('$0.000050'));
  assert.ok(markdown.endsWith('\n'));
});

test('buildReport con estado vacío no inventa mediciones ni costos', () => {
  const meter = createContextMeter({ windowTokens: 100, clock: createManualClock() });
  const report = buildReport(inputFor(meter));
  assert.equal(report.operations, 0);
  assert.equal(report.cache.coverage, 0);
  assert.equal(report.cache.hitRate, null);
  assert.deepEqual(report.byRun, []);
  assert.deepEqual(report.alerts, []);
});

test('buildReport filtra alertas por corrida', () => {
  const meter = createContextMeter({ windowTokens: 100, clock: createManualClock() });
  const report = buildReport({
    ...inputFor(meter),
    filter: { runId: 'otra' },
  });
  assert.deepEqual(report.alerts, []);
});
