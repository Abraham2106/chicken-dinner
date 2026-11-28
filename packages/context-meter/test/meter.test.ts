import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isContextMeterError } from '../src/errors.ts';
import { createContextMeter, type ContextMeterOptions } from '../src/meter.ts';
import { createStaticPriceTable } from '../src/pricing.ts';
import { createAlertRecorder, createFakeCacheProbe, createManualClock } from '../src/testing.ts';
import type { PricePerMillion } from '../src/types.ts';

const WHEN = '2026-11-27T00:00:00.000Z';
const PRICE: PricePerMillion = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };

function makeMeter(overrides: Partial<ContextMeterOptions> = {}) {
  return createContextMeter({ windowTokens: 1_000, clock: createManualClock(), ...overrides });
}

test('record acumula por corrida, modelo, proveedor y tool', async () => {
  const meter = makeMeter();
  await meter.record({
    runId: 'run-1', provider: 'anthropic', model: 'claude', tool: 'buscar',
    input: 10, output: 20, cache: { source: 'provider', reads: 30, writes: 5, at: WHEN },
  });
  await meter.record({ runId: 'run-1', provider: 'anthropic', model: 'claude', input: 1, output: 2 });
  await meter.record({ runId: 'run-2', provider: 'ollama', model: 'local', tool: 'leer', input: 100, output: 50 });

  const all = meter.snapshot();
  assert.equal(all.operations, 3);
  assert.equal(all.totalTokens, 218);
  assert.deepEqual(all.tokens, { input: 111, output: 72, cacheRead: 30, cacheWrite: 5 });
  assert.equal(all.cache.measuredOperations, 1);
  assert.equal(all.cache.unmeasuredOperations, 2);
  assert.equal(all.cache.coverage, 0.3333);
  assert.equal(all.cache.hitRate, 0.2128);

  assert.equal(meter.snapshot({ runId: 'run-1' }).totalTokens, 68);
  assert.equal(meter.snapshot({ provider: 'ollama' }).operations, 1);
  assert.equal(meter.snapshot({ model: 'claude' }).operations, 2);
  assert.equal(meter.snapshot({ tool: 'buscar' }).totalTokens, 65);
  assert.equal(meter.snapshot({ runId: 'inexistente' }).operations, 0);
  assert.deepEqual(meter.snapshot().records.map((record) => record.id), ['u1', 'u2', 'u3']);
});

test('snapshot devuelve copias aisladas', async () => {
  const meter = makeMeter();
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 2 });
  const snapshot = meter.snapshot();
  const mutable = snapshot.records[0];
  assert.ok(mutable);
  (mutable.tokens as { input: number }).input = 999;
  (mutable.cache as { measured: boolean }).measured = true;
  assert.equal(meter.snapshot().records[0]?.tokens.input, 1);
  assert.equal(meter.snapshot().records[0]?.cache.measured, false);
});

test('sin evidencia de caché no se estima ningún token de caché', async () => {
  const meter = makeMeter();
  const record = await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 10, output: 5 });
  assert.equal(record.tokens.cacheRead, 0);
  assert.equal(record.tokens.cacheWrite, 0);
  assert.equal(record.cache.measured, false);
  assert.equal(record.cache.source, null);
  assert.equal(meter.snapshot().cache.coverage, 0);
  assert.equal(meter.snapshot().cache.hitRate, 0);
});

test('la evidencia explícita prevalece sobre la sonda inyectada', async () => {
  const probe = createFakeCacheProbe([{ source: 'sonda', reads: 7, writes: 1, at: WHEN }]);
  const meter = makeMeter({ cacheProbe: probe });
  const probed = await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1 });
  assert.equal(probed.tokens.cacheRead, 7);
  assert.equal(probed.cache.source, 'sonda');
  assert.equal(probe.pending, 0);

  const explicit = await meter.record({
    runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1,
    cache: { source: 'provider', reads: 99, writes: 0, at: WHEN },
  });
  assert.equal(explicit.tokens.cacheRead, 99);
  assert.equal(explicit.cache.source, 'provider');
  assert.equal(probe.pending, 0);
  assert.equal(probe.inputs.length, 1);
});

test('un fallo de la sonda se propaga y no registra la operación', async () => {
  const cause = new Error('gateway caído');
  const meter = makeMeter({
    cacheProbe: {
      name: 'sonda-rota',
      measure(): never {
        throw cause;
      },
    },
  });
  await assert.rejects(
    () => meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1 }),
    (error: unknown) => isContextMeterError(error, 'measurement_failed') && (error as Error).cause === cause,
  );
  assert.equal(meter.snapshot().operations, 0);
});

test('un fallo del destino de alertas se propaga como error tipado', async () => {
  const meter = makeMeter({
    windowTokens: 10,
    alertSink: {
      emit(): void {
        throw new Error('sink caído');
      },
    },
  });
  await assert.rejects(
    () => meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 10, output: 0 }),
    (error: unknown) => isContextMeterError(error, 'sink_failed'),
  );
  assert.equal(meter.alerts().length, 1);
});

test('record rechaza eventos inválidos con errores tipados', async () => {
  const meter = makeMeter();
  const base = { runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 1 };
  const cases: unknown[] = [
    null,
    { ...base, runId: '' },
    { ...base, input: -1 },
    { ...base, output: 1.5 },
    { ...base, at: 'no-fecha' },
    { ...base, cache: { source: '', reads: 1, at: WHEN } },
  ];
  for (const event of cases) {
    await assert.rejects(
      () => meter.record(event as never),
      (error: unknown) => error instanceof Error,
    );
  }
  assert.equal(meter.snapshot().operations, 0);
});

test('sin tamaño de ventana aplicable, el evento falla con not_found', async () => {
  const meter = createContextMeter({
    clock: createManualClock(),
    windows: [{ provider: 'anthropic', model: 'claude', tokens: 100 }],
  });
  await assert.rejects(
    () => meter.record({ runId: 'run-1', provider: 'otro', model: 'otro', input: 1, output: 1 }),
    (error: unknown) => isContextMeterError(error, 'not_found'),
  );
});

test('record usa el reloj y el generador de ids inyectados', async () => {
  const clock = createManualClock();
  const meter = makeMeter({ clock, idGenerator: () => 'id-fijo' });
  clock.advance(1_000);
  const record = await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 0 });
  assert.equal(record.at, '2026-11-27T00:00:01.000Z');
  assert.equal(record.id, 'id-fijo');
});

test('cost calcula por corrida con precios inyectados y falla sin precio', async () => {
  const meter = makeMeter();
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1_000_000, output: 0 });
  await meter.record({ runId: 'run-2', provider: 'p', model: 'm', input: 500_000, output: 0 });
  const prices = createStaticPriceTable([{ provider: '*', model: '*', price: PRICE }]);
  const cost = meter.cost(prices);
  assert.equal(cost.usd, 1.5);
  assert.deepEqual(cost.byRun.map((row) => [row.key, row.usd]), [['run-1', 1], ['run-2', 0.5]]);
  assert.equal(meter.cost(prices, { runId: 'run-1' }).usd, 1);
  assert.throws(
    () => meter.cost(createStaticPriceTable([])),
    (error: unknown) => isContextMeterError(error, 'missing_price'),
  );
});

test('la fachada expone reportes JSON y Markdown con el costo inyectado', async () => {
  const meter = makeMeter();
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 10, output: 0 });
  const prices = createStaticPriceTable([{ provider: '*', model: '*', price: PRICE }]);
  const json = JSON.parse(meter.toJson({ prices, now: WHEN }));
  assert.equal(json.totalTokens, 10);
  assert.equal(json.cost.usd, 0.00001);
  const markdown = meter.toMarkdown({ prices, now: WHEN });
  assert.ok(markdown.includes('$0.000010'));
  assert.ok(markdown.includes('- Generado: 2026-11-27T00:00:00.000Z'));
});

test('resetRun limpia una corrida y rearma su alerta', async () => {
  const alerts = createAlertRecorder();
  const meter = makeMeter({ windowTokens: 10, alertSink: alerts });
  await meter.record({ runId: 'a', provider: 'p', model: 'm', input: 5, output: 0 });
  await meter.record({ runId: 'a', provider: 'p', model: 'm', input: 5, output: 0 });
  await meter.record({ runId: 'b', provider: 'p', model: 'm', input: 10, output: 0 });
  assert.equal(alerts.alerts.length, 2);

  meter.resetRun('a');
  assert.equal(meter.snapshot({ runId: 'a' }).operations, 0);
  assert.equal(meter.snapshot({ runId: 'b' }).operations, 1);
  await meter.record({ runId: 'a', provider: 'p', model: 'm', input: 10, output: 0 });
  assert.equal(alerts.alerts.length, 3);

  meter.resetRun();
  assert.equal(meter.snapshot().operations, 0);
  assert.equal(meter.alerts().length, 3);
});
