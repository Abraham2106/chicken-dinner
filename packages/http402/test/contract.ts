// Contrato reutilizable para cualquier implementación de SessionBudget y del
// cliente 402. Lo invocan los tests concretos con sus propias fábricas.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { x402RequiredHeader } from '../src/testing.ts';
import type { HttpRequest, HttpResponse } from '../src/transport.ts';
import type { PaymentClient } from '../src/client.ts';
import type { SessionBudget, SpendLimit } from '../src/types.ts';

export function budgetContract(make: (limits: readonly SpendLimit[]) => SessionBudget): void {
  describe('contrato SessionBudget', () => {
    it('rechaza un gasto por encima del límite o en moneda sin presupuesto', () => {
      const budget = make([{ currency: 'USDC', maxMinor: 100n }]);
      assert.equal(budget.canSpend('usdc', 100n), true);
      assert.equal(budget.canSpend('USDC', 101n), false);
      assert.equal(budget.canSpend('EUR', 1n), false);
      assert.equal(budget.canSpend('USDC', -1n), false);
    });

    it('reservar dos veces con la misma clave no duplica el cargo', () => {
      const budget = make([{ currency: 'USDC', maxMinor: 100n }]);
      budget.reserve('p1', 'USDC', 60n);
      budget.reserve('p1', 'USDC', 60n);
      assert.equal(budget.canSpend('USDC', 40n), true);
      assert.equal(budget.canSpend('USDC', 41n), false);
    });

    it('confirmar es idempotente', () => {
      const budget = make([{ currency: 'USDC', maxMinor: 100n }]);
      budget.reserve('p1', 'USDC', 60n);
      budget.commit('p1');
      budget.commit('p1');
      assert.equal(budget.snapshot().spent['USDC'], '60');
      assert.equal(budget.canSpend('USDC', 41n), false);
    });

    it('liberar devuelve la reserva al presupuesto', () => {
      const budget = make([{ currency: 'USDC', maxMinor: 100n }]);
      budget.reserve('p1', 'USDC', 70n);
      budget.release('p1');
      assert.equal(budget.canSpend('USDC', 100n), true);
      assert.equal(Object.keys(budget.snapshot().reserved).length, 0);
    });

    it('reservar por encima del tope lanza un error tipado, no un valor falso', () => {
      const budget = make([{ currency: 'USDC', maxMinor: 100n }]);
      budget.reserve('p1', 'USDC', 70n);
      assert.throws(
        () => budget.reserve('p2', 'USDC', 40n),
        (error: unknown) => error instanceof Http402Error && error.code === 'budget_exceeded',
      );
    });
  });
}

export interface ClientScenario {
  readonly responses: readonly HttpResponse[];
  readonly approve: boolean;
  readonly proofId?: string;
  readonly limits: readonly SpendLimit[];
}

export interface ClientHarness {
  readonly client: PaymentClient;
  readonly requests: HttpRequest[];
  counts(): { approvals: number; payers: number };
}

export function sampleRequest(): HttpRequest {
  return {
    method: 'POST',
    url: 'https://agi.apify.com/protocols/x402/prepaid-tokens?amount=1&currency=usd',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  };
}

export function sampleX402Response(): HttpResponse {
  return {
    status: 402,
    body: '',
    headers: {
      'payment-required': x402RequiredHeader([
        {
          scheme: 'exact',
          network: 'eip155:8453',
          asset: 'USDC',
          amount: '5000000',
          payTo: '0xpayee',
          description: 'Prepaid token',
        },
      ]),
    },
  };
}

export function clientContract(make: (scenario: ClientScenario) => ClientHarness): void {
  describe('contrato PaymentClient', () => {
    it('exige aprobación antes de firmar y reenvía la prueba en la cabecera x402', async () => {
      const harness = make({
        responses: [sampleX402Response(), { status: 200, body: '{"token":"t"}', headers: {} }],
        approve: true,
        proofId: 'p-1',
        limits: [{ currency: 'USDC', maxMinor: 10_000_000n }],
      });
      const outcome = await harness.client.send(sampleRequest());
      assert.equal(outcome.kind, 'ok');
      if (outcome.kind !== 'ok') return;
      assert.equal(outcome.paid, true);
      assert.equal(outcome.proofId, 'p-1');
      assert.deepEqual(harness.counts(), { approvals: 1, payers: 1 });
      assert.equal(harness.requests.length, 2);
      assert.equal(harness.requests[1]?.headers['PAYMENT-SIGNATURE'], 'firma-p-1');
    });

    it('sin aprobación no se llama al firmante', async () => {
      const harness = make({
        responses: [sampleX402Response()],
        approve: false,
        limits: [{ currency: 'USDC', maxMinor: 10_000_000n }],
      });
      await assert.rejects(
        harness.client.send(sampleRequest()),
        (error: unknown) => error instanceof Http402Error && error.code === 'approval_denied',
      );
      assert.deepEqual(harness.counts(), { approvals: 1, payers: 0 });
    });

    it('el tope de gasto impide pagar antes de firmar', async () => {
      const harness = make({
        responses: [sampleX402Response()],
        approve: true,
        limits: [{ currency: 'USDC', maxMinor: 100n }],
      });
      await assert.rejects(
        harness.client.send(sampleRequest()),
        (error: unknown) => error instanceof Http402Error && error.code === 'budget_exceeded',
      );
      assert.deepEqual(harness.counts(), { approvals: 0, payers: 0 });
    });

    it('un 500 no provoca un segundo pago: se reenvía la misma prueba', async () => {
      const harness = make({
        responses: [
          sampleX402Response(),
          { status: 500, body: 'confirmación pendiente', headers: {} },
          { status: 200, body: '{"token":"t"}', headers: {} },
        ],
        approve: true,
        proofId: 'p-500',
        limits: [{ currency: 'USDC', maxMinor: 10_000_000n }],
      });
      const first = await harness.client.send(sampleRequest());
      assert.equal(first.kind, 'unconfirmed');
      const second = await harness.client.send(sampleRequest());
      assert.equal(second.kind, 'ok');
      assert.deepEqual(harness.counts(), { approvals: 1, payers: 1 });
      assert.equal(harness.requests.length, 3);
      assert.equal(harness.requests[1]?.headers['PAYMENT-SIGNATURE'], 'firma-p-500');
      assert.equal(harness.requests[2]?.headers['PAYMENT-SIGNATURE'], 'firma-p-500');
    });
  });
}
