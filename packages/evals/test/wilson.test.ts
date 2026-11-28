// Intervalo de Wilson y cuantil normal: valores conocidos, bordes y monotonía.

import assert from 'node:assert/strict';
import test from 'node:test';
import { EvalsError, normalQuantile, wilsonInterval } from '../src/index.ts';

function approx(actual: number, expected: number, tolerance: number, message: string): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} ≈ ${expected}`);
}

test('normalQuantile coincide con los valores tabulados', () => {
  approx(normalQuantile(0.975), 1.959963984540054, 1e-7, 'z(0.975)');
  approx(normalQuantile(0.995), 2.5758293035489004, 1e-7, 'z(0.995)');
  approx(normalQuantile(0.95), 1.6448536269514722, 1e-7, 'z(0.95)');
  approx(normalQuantile(0.5), 0, 1e-12, 'z(0.5)');
});

test('normalQuantile rechaza probabilidades fuera de (0, 1)', () => {
  for (const p of [0, 1, -0.1, 1.1, Number.NaN]) {
    assert.throws(
      () => normalQuantile(p),
      (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
    );
  }
});

test('Wilson para 9/10 al 95 % da la cota inferior conocida', () => {
  const interval = wilsonInterval(9, 10, 0.95);
  approx(interval.z, 1.959963984540054, 1e-7, 'z');
  approx(interval.point, 0.9, 1e-12, 'punto');
  assert.ok(interval.lower > 0.59 && interval.lower < 0.60, `lower=${interval.lower}`);
  assert.ok(interval.upper > 0.97 && interval.upper < 0.99, `upper=${interval.upper}`);
  assert.ok(interval.lower < interval.point && interval.upper > interval.point);
});

test('Wilson respeta los bordes 0 y 1', () => {
  const none = wilsonInterval(0, 10, 0.95);
  assert.equal(none.lower, 0);
  assert.ok(none.upper > 0 && none.upper < 0.4);
  const all = wilsonInterval(10, 10, 0.95);
  assert.equal(all.upper, 1);
  assert.ok(all.lower > 0.6 && all.lower < 1);
});

test('sin muestras no hay evidencia: intervalo [0, 1] con total 0', () => {
  const interval = wilsonInterval(0, 0);
  assert.equal(interval.total, 0);
  assert.equal(interval.successes, 0);
  assert.equal(interval.point, 0);
  assert.equal(interval.lower, 0);
  assert.equal(interval.upper, 1);
});

test('la cota inferior crece con el número de aciertos', () => {
  const lowers = [0, 1, 2, 3, 4, 5].map((successes) => wilsonInterval(successes, 5).lower);
  for (let i = 1; i < lowers.length; i += 1) {
    const previous = lowers[i - 1];
    const current = lowers[i];
    if (previous === undefined || current === undefined) throw new Error('falta un valor');
    assert.ok(current > previous, `${current} debe ser mayor que ${previous}`);
  }
});

test('más muestras con la misma tasa estrechan el intervalo', () => {
  const small = wilsonInterval(5, 10);
  const large = wilsonInterval(50, 100);
  assert.ok(large.lower > small.lower, 'sube la cota inferior');
  assert.ok(large.upper < small.upper, 'baja la cota superior');
});

test('más confianza ensancha el intervalo', () => {
  const narrow = wilsonInterval(9, 10, 0.9);
  const wide = wilsonInterval(9, 10, 0.99);
  assert.ok(wide.lower < narrow.lower);
  assert.ok(wide.upper > narrow.upper);
  assert.ok(wide.z > narrow.z);
});

test('parámetros inválidos lanzan invalid_option', () => {
  assert.throws(
    () => wilsonInterval(-1, 10),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
  assert.throws(
    () => wilsonInterval(11, 10),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
  assert.throws(
    () => wilsonInterval(1.5, 10),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
  assert.throws(
    () => wilsonInterval(1, 10, 1),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
});
