import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContextMeter } from '../src/meter.ts';
import { createAlertRecorder, createManualClock } from '../src/testing.ts';
import type { WindowAlert } from '../src/types.ts';

const WHEN = '2026-11-27T00:00:00.000Z';

function makeMeter(options: { windowTokens?: number; threshold?: number; sink?: ReturnType<typeof createAlertRecorder> } = {}) {
  return createContextMeter({
    windowTokens: options.windowTokens ?? 100,
    alertThreshold: options.threshold,
    clock: createManualClock(),
    alertSink: options.sink,
  });
}

test('el umbral por omisión es 40 % y la alerta se dispara al alcanzarlo', async () => {
  const sink = createAlertRecorder();
  const meter = makeMeter({ sink });
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 20, output: 0 });
  assert.equal(meter.window({ runId: 'run-1' }).state, 'ok');
  assert.equal(sink.alerts.length, 0);

  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 20, output: 0 });
  const status = meter.window({ runId: 'run-1' });
  assert.equal(status.state, 'alert');
  assert.equal(status.percent, 40);
  assert.equal(status.threshold, 0.4);
  assert.equal(status.crossedAt, WHEN);
  assert.equal(sink.alerts.length, 1);

  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 1, output: 0 });
  assert.equal(sink.alerts.length, 1, 'la alerta se emite una sola vez por corrida');
});

test('la alerta incluye los tokens medidos y la fecha del reloj inyectado', async () => {
  const sink = createAlertRecorder();
  const clock = createManualClock();
  const meter = createContextMeter({ windowTokens: 100, clock, alertSink: sink });
  clock.advance(5_000);
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 40, output: 0 });
  const alert: WindowAlert | undefined = sink.alerts[0];
  assert.ok(alert);
  assert.deepEqual(alert, {
    runId: 'run-1',
    at: '2026-11-27T00:00:05.000Z',
    usedTokens: 40,
    windowTokens: 100,
    ratio: 0.4,
    percent: 40,
    threshold: 0.4,
  });
});

test('el umbral se puede inyectar sin cambiar la regla por omisión', async () => {
  const meter = makeMeter({ threshold: 0.5 });
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 45, output: 0 });
  assert.equal(meter.window({ runId: 'run-1' }).state, 'ok');
  await meter.record({ runId: 'run-1', provider: 'p', model: 'm', input: 5, output: 0 });
  assert.equal(meter.window({ runId: 'run-1' }).state, 'alert');
});

test('el porcentaje y la alerta son independientes por corrida', async () => {
  const sink = createAlertRecorder();
  const meter = makeMeter({ sink });
  await meter.record({ runId: 'a', provider: 'p', model: 'm', input: 10, output: 0 });
  await meter.record({ runId: 'b', provider: 'p', model: 'm', input: 40, output: 0 });
  assert.equal(meter.window({ runId: 'a' }).percent, 10);
  assert.equal(meter.window({ runId: 'b' }).percent, 40);
  assert.deepEqual(sink.alerts.map((alert) => alert.runId), ['b']);
});

test('ventanas por modelo tienen precedencia sobre comodines', async () => {
  const meter = createContextMeter({
    clock: createManualClock(),
    windows: [
      { provider: '*', model: '*', tokens: 1_000 },
      { provider: 'anthropic', model: '*', tokens: 200 },
      { provider: 'anthropic', model: 'claude', tokens: 100 },
    ],
  });
  await meter.record({ runId: 'exacta', provider: 'anthropic', model: 'claude', input: 50, output: 0 });
  await meter.record({ runId: 'proveedor', provider: 'anthropic', model: 'otro', input: 50, output: 0 });
  await meter.record({ runId: 'global', provider: 'ollama', model: 'local', input: 50, output: 0 });

  assert.equal(meter.window({ runId: 'exacta', provider: 'anthropic', model: 'claude' }).percent, 50);
  assert.equal(meter.window({ runId: 'proveedor', provider: 'anthropic', model: 'otro' }).percent, 25);
  assert.equal(meter.window({ runId: 'global', provider: 'ollama', model: 'local' }).percent, 5);
  assert.equal(meter.window().windowTokens, 1_000, 'el comodín global es la ventana agregada');
});

test('sin ventana agregada, window() sin filtro falla en lugar de inventar el denominador', () => {
  const meter = createContextMeter({
    clock: createManualClock(),
    windows: [{ provider: 'anthropic', model: 'claude', tokens: 100 }],
  });
  assert.throws(() => meter.window(), (error: unknown) => (error as Error).name === 'ContextMeterError');
});
