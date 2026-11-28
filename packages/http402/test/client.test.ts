import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error, isHttp402Error } from '../src/errors.ts';
import { createPaymentClient } from '../src/client.ts';
import { createSessionBudget } from '../src/budget.ts';
import { fetchTransport } from '../src/transport.ts';
import type { HttpTransport } from '../src/transport.ts';
import type { ApprovalFn, PayerFn } from '../src/types.ts';
import { buildMppCreditsRequest } from '../src/mpp.ts';
import {
  createFakePayer,
  createManualApproval,
  createQueueTransport,
  mppAuthenticateHeader,
  proofFor,
  startFakeServer,
  x402RequiredHeader,
} from '../src/testing.ts';
import {
  clientContract,
  sampleRequest,
  sampleX402Response,
  type ClientHarness,
  type ClientScenario,
} from './contract.ts';

function make(scenario: ClientScenario): ClientHarness {
  const { transport, requests } = createQueueTransport(scenario.responses);
  let approvals = 0;
  let payers = 0;
  const approval: ApprovalFn = () => {
    approvals += 1;
    return scenario.approve;
  };
  const payer: PayerFn = (request) => {
    payers += 1;
    return proofFor(request.scheme, scenario.proofId ?? 'p-1');
  };
  const client = createPaymentClient({
    transport,
    approval,
    payer,
    budget: createSessionBudget({ limits: scenario.limits }),
  });
  return { client, requests, counts: () => ({ approvals, payers }) };
}

clientContract(make);

describe('PaymentClient: casos adicionales', () => {
  it('flujo x402 completo contra un servidor node:http falso', async () => {
    const required = x402RequiredHeader([
      { scheme: 'exact', network: 'eip155:8453', asset: 'USDC', amount: '1000000', payTo: '0xpayee' },
    ]);
    let seen: string | null = null;
    const server = await startFakeServer((request) => {
      const signature = request.headers['payment-signature'];
      if (signature === 'firma-real') {
        seen = signature;
        return { status: 200, body: '{"token":"t"}', headers: { 'content-type': 'application/json' } };
      }
      return { status: 402, body: '', headers: { 'PAYMENT-REQUIRED': required } };
    });
    try {
      const approval = createManualApproval(true);
      const payer = createFakePayer([proofFor('x402', 'real', 'firma-real')]);
      const client = createPaymentClient({
        transport: fetchTransport(),
        approval: approval.approval,
        payer: payer.payer,
        budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 2_000_000n }] }),
      });
      const outcome = await client.send({ method: 'GET', url: `${server.url}/prepaid`, headers: {} });
      assert.equal(outcome.kind, 'ok');
      assert.equal(seen, 'firma-real');
      assert.equal(approval.calls.length, 1);
      assert.equal(payer.calls.length, 1);
      assert.match(approval.calls[0]?.reason ?? '', /1\.000000 USDC/);
      assert.equal(client.pendingCount(), 0);
    } finally {
      await server.close();
    }
  });

  it('flujo MPP: la misma credencial se reenvía tras un 500 y no se firma dos veces', async () => {
    const authenticate = mppAuthenticateHeader([{ amount: '500', currency: 'usd', description: 'Add $5 of credit' }]);
    let confirmations = 0;
    const server = await startFakeServer((request) => {
      if (request.headers['payment-authorization'] === 'credencial-mpp') {
        confirmations += 1;
        return confirmations === 1 ? { status: 500, body: 'sin confirmar' } : { status: 200, body: 'paid' };
      }
      return { status: 402, body: '', headers: { 'WWW-Authenticate': authenticate } };
    });
    try {
      const payer = createFakePayer([proofFor('mpp', 'm1', 'credencial-mpp')]);
      const client = createPaymentClient({
        transport: fetchTransport(),
        approval: createManualApproval(true).approval,
        payer: payer.payer,
        budget: createSessionBudget({ limits: [{ currency: 'USD', maxMinor: 1_000n }] }),
      });
      const request = buildMppCreditsRequest({
        auth: { kind: 'direct', baseUrl: server.url, token: 'fly-token' },
        orgSlug: 'personal',
        amount: '5',
      });
      const first = await client.send(request);
      assert.equal(first.kind, 'unconfirmed');
      assert.equal(client.pendingCount(), 1);
      const second = await client.send(request);
      assert.equal(second.kind, 'ok');
      assert.equal(payer.calls.length, 1);
      assert.equal(confirmations, 2);
      assert.equal(client.pendingCount(), 0);
    } finally {
      await server.close();
    }
  });

  it('un 403 antes del pago se lanza como api_error, no como "no hace falta pagar"', async () => {
    const { transport } = createQueueTransport([{ status: 403, body: 'necesita tarjeta', headers: {} }]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: createFakePayer([]).payer,
      budget: createSessionBudget({ limits: [] }),
    });
    await assert.rejects(
      client.send(sampleRequest()),
      (error: unknown) => error instanceof Http402Error && error.code === 'api_error' && error.status === 403,
    );
  });

  it('si falla la red al pagar, el reintento reenvía la misma prueba sin volver a firmar', async () => {
    let attempt = 0;
    const transport: HttpTransport = async () => {
      attempt += 1;
      if (attempt === 1) return sampleX402Response();
      if (attempt === 2) throw new Error('red caída');
      return { status: 200, body: 'ok', headers: {} };
    };
    const payer = createFakePayer([proofFor('x402', 'r1', 'firma-r1')]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: payer.payer,
      budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 10_000_000n }] }),
    });
    await assert.rejects(
      client.send(sampleRequest()),
      (error: unknown) => isHttp402Error(error, 'transport'),
    );
    assert.equal(client.pendingCount(), 1);
    const outcome = await client.send(sampleRequest());
    assert.equal(outcome.kind, 'ok');
    assert.equal(payer.calls.length, 1);
    assert.equal(attempt, 3);
  });

  it('un segundo 402 tras pagar rechaza la prueba sin pagar de nuevo', async () => {
    const { transport, requests } = createQueueTransport([
      sampleX402Response(),
      { status: 402, body: 'otra vez', headers: {} },
    ]);
    const payer = createFakePayer([proofFor('x402', 'r1'), proofFor('x402', 'r2')]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: payer.payer,
      budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 10_000_000n }] }),
    });
    await assert.rejects(
      client.send(sampleRequest()),
      (error: unknown) => error instanceof Http402Error && error.code === 'payment_rejected',
    );
    assert.equal(payer.calls.length, 1);
    assert.equal(requests.length, 2);
  });

  it('un 429 conserva la prueba e informa del Retry-After', async () => {
    const { transport } = createQueueTransport([
      sampleX402Response(),
      { status: 429, body: '', headers: { 'Retry-After': '60' } },
    ]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: createFakePayer([proofFor('x402', 'p429')]).payer,
      budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 10_000_000n }] }),
    });
    const outcome = await client.send(sampleRequest());
    assert.equal(outcome.kind, 'unconfirmed');
    if (outcome.kind !== 'unconfirmed') return;
    assert.match(outcome.guidance, /60/);
    assert.equal(client.pendingCount(), 1);
  });

  it('una prueba con el esquema equivocado se rechaza antes del reintento', async () => {
    const { transport, requests } = createQueueTransport([sampleX402Response()]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: () => ({ id: 'x', scheme: 'mpp', headerName: 'Payment-Authorization', headerValue: 'v' }),
      budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 10_000_000n }] }),
    });
    await assert.rejects(
      client.send(sampleRequest()),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_proof',
    );
    assert.equal(requests.length, 1);
  });

  it('la aprobación es obligatoria desde la construcción del cliente', () => {
    assert.throws(
      () =>
        createPaymentClient({
          transport: async () => ({ status: 200, body: '', headers: {} }),
          approval: undefined as unknown as ApprovalFn,
          payer: createFakePayer([]).payer,
          budget: createSessionBudget({ limits: [] }),
        }),
      (error: unknown) => error instanceof Http402Error && error.code === 'approval_required',
    );
  });

  it('permite seleccionar una oferta concreta del desafío', async () => {
    const required = x402RequiredHeader([
      { scheme: 'exact', network: 'eip155:8453', asset: 'USDC', amount: '5000000' },
      { scheme: 'exact', network: 'solana:mainnet', asset: 'USDC', amount: '3000000' },
    ]);
    const { transport } = createQueueTransport([
      { status: 402, body: '', headers: { 'payment-required': required } },
      { status: 200, body: 'ok', headers: {} },
    ]);
    const payer = createFakePayer([proofFor('x402', 'sel')]);
    const client = createPaymentClient({
      transport,
      approval: createManualApproval(true).approval,
      payer: payer.payer,
      budget: createSessionBudget({ limits: [{ currency: 'USDC', maxMinor: 10_000_000n }] }),
      selectRequest: (requests) => {
        const chosen = requests[1];
        if (chosen === undefined) throw new Error('sin segunda oferta');
        return chosen;
      },
    });
    const outcome = await client.send(sampleRequest());
    assert.equal(outcome.kind, 'ok');
    assert.equal(payer.calls[0]?.network, 'solana:mainnet');
    assert.equal(payer.calls[0]?.amountMinor, 3_000_000n);
  });
});
