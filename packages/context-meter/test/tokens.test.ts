import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isContextMeterError } from '../src/errors.ts';
import { addTokens, emptyTokens, evaluateWindow, toPercent, totalTokens } from '../src/tokens.ts';
import type { TokenCounts } from '../src/types.ts';

const BASE: TokenCounts = { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 };

test('emptyTokens devuelve las cuatro clases a cero', () => {
  assert.deepEqual(emptyTokens(), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('addTokens suma sin mutar los operandos', () => {
  const a: TokenCounts = { ...BASE };
  const b: TokenCounts = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };
  assert.deepEqual(addTokens(a, b), { input: 11, output: 22, cacheRead: 33, cacheWrite: 44 });
  assert.deepEqual(a, BASE);
  assert.deepEqual(b, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
});

test('totalTokens incluye lecturas y escrituras de caché', () => {
  assert.equal(totalTokens(BASE), 100);
  assert.equal(totalTokens(emptyTokens()), 0);
});

test('totalTokens rechaza cantidades negativas, fraccionarias y no numéricas', () => {
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null]) {
    assert.throws(
      () => totalTokens({ ...BASE, output: bad as number }),
      (error: unknown) => isContextMeterError(error, 'invalid_usage'),
    );
  }
});

test('toPercent redondea a dos decimales sin locale', () => {
  assert.equal(toPercent(0.4), 40);
  assert.equal(toPercent(1 / 3), 33.33);
  assert.equal(toPercent(2), 200);
  assert.throws(
    () => toPercent(-0.01),
    (error: unknown) => isContextMeterError(error, 'invalid_option'),
  );
});

test('evaluateWindow aplica la regla del 40 % en el límite exacto', () => {
  const atLimit = evaluateWindow({ input: 40, output: 0, cacheRead: 0, cacheWrite: 0 }, 100, 0.4);
  assert.equal(atLimit.state, 'alert');
  assert.equal(atLimit.percent, 40);
  assert.equal(atLimit.ratio, 0.4);
  assert.equal(atLimit.threshold, 0.4);

  const below = evaluateWindow({ input: 39, output: 0, cacheRead: 0, cacheWrite: 0 }, 100, 0.4);
  assert.equal(below.state, 'ok');
  assert.equal(below.percent, 39);

  const above = evaluateWindow({ input: 0, output: 0, cacheRead: 0, cacheWrite: 61 }, 100, 0.4);
  assert.equal(above.state, 'alert');
  assert.equal(above.percent, 61);
});

test('evaluateWindow respeta un umbral inyectado distinto', () => {
  const tokens = { input: 45, output: 0, cacheRead: 0, cacheWrite: 0 };
  assert.equal(evaluateWindow(tokens, 100, 0.5).state, 'ok');
  assert.equal(evaluateWindow(tokens, 100, 0.45).state, 'alert');
});

test('evaluateWindow rechaza ventanas y umbrales inválidos', () => {
  for (const windowTokens of [0, -1, 1.5, Number.NaN]) {
    assert.throws(
      () => evaluateWindow(emptyTokens(), windowTokens, 0.4),
      (error: unknown) => isContextMeterError(error, 'invalid_option'),
    );
  }
  for (const threshold of [0, -0.1, 1.1, Number.NaN]) {
    assert.throws(
      () => evaluateWindow(emptyTokens(), 100, threshold),
      (error: unknown) => isContextMeterError(error, 'invalid_option'),
    );
  }
});
