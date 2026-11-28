// Contrato del adapter en memoria y comportamiento del cliente con él.
// La aprobación siempre la simula el test (el humano en la app de Link);
// el cliente NO tiene método approve.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS } from '../src/constants.ts';
import { cardSummary } from '../src/card.ts';
import { createLinkPayments } from '../src/client.ts';
import { isLinkPaymentsError } from '../src/errors.ts';
import {
  createFakeLinkPayments,
  createManualClock,
  createManualSleep,
  createMemoryLinkExecutor,
  sampleInput,
  validContext,
} from '../src/testing.ts';
import { runLinkContract } from './contract.ts';

runLinkContract('memoria', async () => {
  const clock = createManualClock();
  const executor = createMemoryLinkExecutor(clock);
  return {
    executor,
    approve: (id: string): void => {
      executor.approve(id);
    },
    decline: (id: string): void => {
      executor.decline(id);
    },
    clock,
    teardown: async (): Promise<void> => {},
  };
});

describe('fake en memoria (específico)', () => {
  it('validContext cumple el mínimo de 100 caracteres', () => {
    assert.ok(validContext().length >= 100);
    assert.ok(validContext('').length >= 100);
  });

  it('el reloj manual solo avanza por orden explícita', () => {
    const clock = createManualClock(1_000);
    assert.equal(clock.now(), 1_000);
    clock.advance(20);
    assert.equal(clock.now(), 1_020);
    clock.set(7);
    assert.equal(clock.now(), 7);
  });

  it('el cliente no expone approve: la aprobación es una acción humana', async () => {
    const fake = createFakeLinkPayments();
    assert.equal('approve' in fake.client, false);
    assert.equal('decline' in fake.client, false);
    const request = await fake.client.create(sampleInput());
    assert.equal(request.status, 'pending_approval');
    await assert.rejects(fake.client.getCard(request.id), (error: unknown) =>
      isLinkPaymentsError(error, 'card_unavailable'),
    );
  });

  it('waitForApproval solo termina cuando el humano aprueba durante el sondeo', async () => {
    const fake = createFakeLinkPayments();
    const request = await fake.client.create(sampleInput());
    const client = createLinkPayments({
      executor: fake.executor,
      clock: fake.clock.now,
      // Simula la notificación de la app de Link entre dos sondeos.
      sleep: async () => {
        fake.approve(request.id);
      },
      pollIntervalMs: 1_000,
    });
    const approved = await client.waitForApproval(request.id);
    assert.equal(approved.status, 'approved');
    assert.notEqual(approved.approvedAt, undefined);
    assert.notEqual(await client.getCard(request.id), undefined);
  });

  it('waitForApproval traduce rechazo, cancelación y vencimiento a errores tipados', async () => {
    const declined = createFakeLinkPayments();
    const a = await declined.client.create(sampleInput());
    declined.decline(a.id);
    await assert.rejects(declined.client.waitForApproval(a.id), (error: unknown) =>
      isLinkPaymentsError(error, 'approval_denied'),
    );

    const canceled = createFakeLinkPayments();
    const b = await canceled.client.create(sampleInput());
    await canceled.client.cancel(b.id);
    await assert.rejects(canceled.client.waitForApproval(b.id), (error: unknown) =>
      isLinkPaymentsError(error, 'request_canceled'),
    );

    const expired = createFakeLinkPayments();
    const c = await expired.client.create(sampleInput());
    expired.clock.advance(APPROVAL_WINDOW_MS);
    await assert.rejects(expired.client.waitForApproval(c.id), (error: unknown) =>
      isLinkPaymentsError(error, 'request_expired'),
    );
  });

  it('waitForApproval respeta timeout, maxPolls y AbortSignal', async () => {
    const fake = createFakeLinkPayments();
    const request = await fake.client.create(sampleInput());
    const client = createLinkPayments({
      executor: fake.executor,
      clock: fake.clock.now,
      sleep: createManualSleep(fake.clock),
      pollIntervalMs: 1_000,
      approvalTimeoutMs: 2_500,
    });
    await assert.rejects(client.waitForApproval(request.id), (error: unknown) =>
      isLinkPaymentsError(error, 'approval_timeout'),
    );

    const other = await fake.client.create(sampleInput());
    await assert.rejects(client.waitForApproval(other.id, { maxPolls: 2 }), (error: unknown) =>
      isLinkPaymentsError(error, 'approval_timeout'),
    );

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(fake.client.waitForApproval(request.id, { signal: controller.signal }), (error: unknown) =>
      isLinkPaymentsError(error, 'aborted'),
    );
  });

  it('la tarjeta deja de entregarse a las 12 h de la aprobación', async () => {
    const fake = createFakeLinkPayments();
    const request = await fake.client.create(sampleInput());
    fake.approve(request.id);
    const card = await fake.client.getCard(request.id);
    assert.equal(card.requestId, request.id);
    fake.clock.advance(CARD_LIFETIME_MS);
    await assert.rejects(fake.client.getCard(request.id), (error: unknown) =>
      isLinkPaymentsError(error, 'card_expired'),
    );
  });

  it('cardSummary redacta número y CVC', async () => {
    const fake = createFakeLinkPayments();
    const request = await fake.client.create(sampleInput());
    fake.approve(request.id);
    const card = await fake.client.getCard(request.id);
    const summary = cardSummary(card);
    assert.equal(summary.includes(card.number), false);
    assert.equal(summary.includes(card.cvc), false);
    assert.match(summary, /redactados/);
  });

  it('el fake solo permite acciones humanas sobre solicitudes pendientes', async () => {
    const clock = createManualClock();
    const executor = createMemoryLinkExecutor(clock);
    const request = await executor.create(sampleInput());
    executor.approve(request.id);
    assert.throws(() => executor.approve(request.id), (error: unknown) => isLinkPaymentsError(error, 'conflict'));
    assert.throws(() => executor.decline(request.id), (error: unknown) => isLinkPaymentsError(error, 'conflict'));
    assert.throws(() => executor.expire(request.id), (error: unknown) => isLinkPaymentsError(error, 'conflict'));
    await assert.rejects(executor.cancel(request.id), (error: unknown) => isLinkPaymentsError(error, 'conflict'));
  });
});
