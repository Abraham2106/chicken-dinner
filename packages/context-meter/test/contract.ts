// Contrato reutilizable para cualquier implementación del puerto ContextMeter.
// Cada caso construye una fachada nueva; no hay skips ni aserciones relajadas.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isContextMeterError } from '../src/errors.ts';
import type { ContextMeter } from '../src/meter.ts';
import { createStaticPriceTable } from '../src/pricing.ts';
import type { PricePerMillion } from '../src/types.ts';

export type MeterFactory = () => ContextMeter;

const WHEN = '2026-11-27T00:00:00.000Z';
const PRICE: PricePerMillion = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };

export function runContextMeterContract(label: string, make: MeterFactory): void {
  test(`${label}: acumula tokens por corrida, modelo, proveedor y tool`, async () => {
    const meter = make();
    await meter.record({
      runId: 'run-1', provider: 'anthropic', model: 'claude', tool: 'buscar',
      input: 10, output: 20, cache: { source: 'provider', reads: 30, writes: 5, at: WHEN },
    });
    await meter.record({ runId: 'run-1', provider: 'anthropic', model: 'claude', input: 1, output: 2 });
    await meter.record({ runId: 'run-2', provider: 'ollama', model: 'local', tool: 'leer', input: 100, output: 50 });
    assert.equal(meter.snapshot().totalTokens, 218);
    assert.equal(meter.snapshot({ runId: 'run-1' }).operations, 2);
    assert.equal(meter.snapshot({ provider: 'ollama' }).totalTokens, 150);
    assert.equal(meter.snapshot({ model: 'claude' }).operations, 2);
    assert.equal(meter.snapshot({ tool: 'leer' }).totalTokens, 150);
  });

  test(`${label}: snapshot aísla copias y no expone estado mutable`, async () => {
    const meter = make();
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 3, output: 4 });
    const snapshot = meter.snapshot();
    const record = snapshot.records[0];
    assert.ok(record);
    (record.tokens as { input: number }).input = 999;
    assert.equal(meter.snapshot().tokens.input, 3);
    assert.equal(meter.alerts().length, 0);
  });

  test(`${label}: caché sin medición no se estima`, async () => {
    const meter = make();
    const record = await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1 });
    assert.equal(record.tokens.cacheRead, 0);
    assert.equal(record.tokens.cacheWrite, 0);
    assert.equal(record.cache.measured, false);
    assert.equal(meter.snapshot().cache.measuredOperations, 0);
    assert.equal(meter.snapshot().cache.unmeasuredOperations, 1);
  });

  test(`${label}: caché medida se contabiliza y se atribuye a su origen`, async () => {
    const meter = make();
    const record = await meter.record({
      runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1,
      cache: { source: 'provider:p', reads: 7, writes: 3, at: WHEN },
    });
    assert.equal(record.tokens.cacheRead, 7);
    assert.equal(record.tokens.cacheWrite, 3);
    assert.equal(record.cache.measured, true);
    assert.equal(record.cache.source, 'provider:p');
    assert.equal(record.cache.at, WHEN);
    assert.equal(meter.snapshot().cache.coverage, 1);
  });

  test(`${label}: alerta al 40 % exacto y una sola vez por corrida`, async () => {
    const meter = make();
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 39, output: 0 });
    assert.equal(meter.alerts().length, 0);
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 0 });
    assert.equal(meter.window({ runId: 'run-1' }).state, 'alert');
    assert.equal(meter.alerts().length, 1);
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 0 });
    assert.equal(meter.alerts().length, 1);
  });

  test(`${label}: costo por corrida exige tabla inyectada`, async () => {
    const meter = make();
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1_000_000, output: 1_000_000 });
    const prices = createStaticPriceTable([{ provider: '*', model: '*', price: PRICE }]);
    const cost = meter.cost(prices);
    assert.equal(cost.usd, 3);
    assert.equal(cost.byRun[0]?.usd, 3);
    assert.throws(
      () => meter.cost(createStaticPriceTable([])),
      (error: unknown) => isContextMeterError(error, 'missing_price'),
    );
  });

  test(`${label}: reportes JSON y Markdown son deterministas`, async () => {
    const meter = make();
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 40, output: 0 });
    const first = meter.toJson({ now: WHEN });
    const second = meter.toJson({ now: WHEN });
    assert.equal(first, second);
    assert.equal((JSON.parse(first) as { totalTokens: number }).totalTokens, 40);
    const markdown = meter.toMarkdown({ now: WHEN });
    assert.ok(markdown.includes('## Por corrida'));
    assert.ok(markdown.includes('run-1'));
  });

  test(`${label}: resetRun limpia contadores y rearma la alerta`, async () => {
    const meter = make();
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 40, output: 0 });
    assert.equal(meter.alerts().length, 1);
    meter.resetRun('run-1');
    assert.equal(meter.snapshot().operations, 0);
    await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 40, output: 0 });
    assert.equal(meter.alerts().length, 2);
  });
}
