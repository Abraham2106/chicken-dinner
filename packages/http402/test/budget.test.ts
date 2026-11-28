import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { createSessionBudget } from '../src/budget.ts';
import { budgetContract } from './contract.ts';

budgetContract(createSessionBudget);

describe('createSessionBudget', () => {
  it('expone un snapshot con los límites y los importes como texto', () => {
    const budget = createSessionBudget({ limits: [{ currency: 'usd', maxMinor: 10_000n }] });
    budget.reserve('p1', 'usd', 2_500n);
    const snapshot = budget.snapshot();
    assert.deepEqual(snapshot.limits, [{ currency: 'USD', maxMinor: 10_000n }]);
    assert.equal(snapshot.reserved['p1'], '2500 USD');
    assert.deepEqual(snapshot.spent, {});
    budget.commit('p1');
    assert.equal(budget.snapshot().spent['USD'], '2500');
  });

  it('rechaza límites negativos al construirse', () => {
    assert.throws(
      () => createSessionBudget({ limits: [{ currency: 'USD', maxMinor: -1n }] }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_option',
    );
  });

  it('devuelve copias: mutar el snapshot no altera el presupuesto', () => {
    const budget = createSessionBudget({ limits: [{ currency: 'USD', maxMinor: 100n }] });
    const snapshot = budget.snapshot();
    (snapshot.limits as Array<{ currency: string; maxMinor: bigint }>)[0] = { currency: 'USD', maxMinor: 999n };
    assert.equal(budget.canSpend('USD', 101n), false);
  });
});
