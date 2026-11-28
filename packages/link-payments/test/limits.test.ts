// Cupos locales: barrera adicional antes de usar la tarjeta. El servidor de
// Link sigue siendo la autoridad; aquí solo se evitan aprobaciones inútiles.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSpendLedger } from '../src/limits.ts';
import { isLinkPaymentsError } from '../src/errors.ts';
import type { SpendRequest, SpendStatus } from '../src/types.ts';

const DAY = 24 * 60 * 60 * 1_000;
const T0 = Date.parse('2026-11-27T12:00:00.000Z');

function request(amountCents: number, status: SpendStatus = 'approved', test = false): SpendRequest {
  return {
    id: 'lsrq_ledger',
    status,
    rawStatus: status,
    merchant: { name: 'Stripe Press', url: 'https://press.stripe.com' },
    amountCents,
    currency: 'usd',
    context: 'x'.repeat(100),
    test,
    createdAt: new Date(T0).toISOString(),
    approvalDeadlineAt: new Date(T0 + 30 * 60_000).toISOString(),
    approvedAt: status === 'approved' || status === 'completed' ? new Date(T0).toISOString() : undefined,
    expiresAt: undefined,
    card: undefined,
  };
}

describe('cupo local', () => {
  it('ventana móvil: solo cuenta lo ocurrido en los últimos ms', () => {
    const ledger = createSpendLedger();
    ledger.record(request(1_000), T0);
    assert.equal(ledger.spentInLast(DAY, T0), 1_000);
    assert.equal(ledger.spentInLast(1_000, T0), 1_000);
    assert.equal(ledger.spentInLast(1_000, T0 + 1_001), 0);
    assert.equal(ledger.spentInLast(DAY, T0 + DAY), 0);
  });

  it('ignora solicitudes de prueba y estados no aprobados', () => {
    const ledger = createSpendLedger();
    ledger.record(request(40_000, 'pending_approval'), T0);
    ledger.record(request(40_000, 'declined'), T0);
    ledger.record(request(40_000, 'approved', true), T0);
    assert.equal(ledger.spentInLast(DAY, T0), 0);
  });

  it('el cupo diario lanza limit_exceeded y no conserva el gasto rechazado', () => {
    const ledger = createSpendLedger({ dailyLimitCents: 5_000 });
    ledger.record(request(3_000), T0);
    assert.throws(() => ledger.record(request(3_000), T0), (error: unknown) =>
      isLinkPaymentsError(error, 'limit_exceeded'),
    );
    assert.equal(ledger.spentInLast(DAY, T0), 3_000);
  });

  it('el cupo de 30 días se aplica aunque el diario esté por debajo', () => {
    const ledger = createSpendLedger({ dailyLimitCents: 100_000, thirtyDayLimitCents: 5_000 });
    ledger.record(request(3_000), T0);
    assert.throws(() => ledger.record(request(3_000), T0 + DAY), (error: unknown) =>
      isLinkPaymentsError(error, 'limit_exceeded'),
    );
    assert.equal(ledger.spentInLast(DAY, T0 + DAY), 0, 'el gasto de ayer ya no cuenta en el cupo diario');
    assert.equal(ledger.spentInLast(30 * DAY, T0 + DAY), 3_000, 'sí cuenta en el cupo de 30 días');
  });

  it('una vez fuera de la ventana de 30 días el gasto vuelve a contar desde cero', () => {
    const ledger = createSpendLedger({ thirtyDayLimitCents: 5_000 });
    ledger.record(request(5_000), T0);
    ledger.record(request(5_000), T0 + 30 * DAY);
    assert.equal(ledger.spentInLast(30 * DAY, T0 + 30 * DAY), 5_000);
  });
});
