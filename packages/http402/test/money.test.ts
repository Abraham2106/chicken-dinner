import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { formatAmount, normalizeCurrency, parseMinorAmount } from '../src/money.ts';

describe('aritmética monetaria', () => {
  it('formatea unidades menores sin coma flotante', () => {
    assert.equal(formatAmount(5_000_000n, 6), '5.000000');
    assert.equal(formatAmount(500n, 2), '5.00');
    assert.equal(formatAmount(1n, 2), '0.01');
    assert.equal(formatAmount(7n, 0), '7');
    assert.equal(formatAmount(-1_234n, 2), '-12.34');
  });

  it('normaliza la moneda y rechaza una moneda vacía', () => {
    assert.equal(normalizeCurrency(' usd '), 'USD');
    assert.equal(normalizeCurrency('0xAbC'), '0XABC');
    assert.throws(
      () => normalizeCurrency('   '),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
    );
  });

  it('parsea importes enteros y rechaza cualquier otro formato', () => {
    assert.equal(parseMinorAmount('0'), 0n);
    assert.equal(parseMinorAmount('5000000'), 5_000_000n);
    for (const bad of ['-1', '1.5', '', '1e3', 'abc']) {
      assert.throws(
        () => parseMinorAmount(bad),
        (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
      );
    }
  });

  it('rechaza decimales fuera de rango', () => {
    assert.throws(
      () => formatAmount(1n, 19),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_option',
    );
  });
});
