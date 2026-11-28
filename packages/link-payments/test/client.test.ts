// Cliente de alto nivel: valida antes de gastar, espera al humano y nunca
// transforma un error de API en "no aprobó" ni en una lista vacía.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalTimeRemainingMs,
  createLinkPayments,
  isApprovalWindowClosed,
  isCardExpired,
} from '../src/client.ts';
import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS } from '../src/constants.ts';
import { LinkPaymentsError, isLinkPaymentsError } from '../src/errors.ts';
import { createFakeLinkPayments, createManualClock, sampleInput } from '../src/testing.ts';
import type { SingleUseCard, SpendRequest, SpendRequestExecutor } from '../src/types.ts';

const T0 = Date.parse('2026-11-27T12:00:00.000Z');

function brokenExecutor(): SpendRequestExecutor {
  const fail = async (): Promise<never> => {
    throw new LinkPaymentsError('transport', 'gateway caído');
  };
  return {
    name: 'roto',
    create: fail,
    retrieve: fail,
    cancel: fail,
    list: fail,
  };
}

describe('cliente de alto nivel', () => {
  it('valida la entrada antes de llamar al ejecutor', async () => {
    const calls: string[] = [];
    const spy: SpendRequestExecutor = {
      name: 'spy',
      async create(): Promise<SpendRequest> {
        calls.push('create');
        throw new Error('no se debió crear');
      },
      async retrieve(): Promise<SpendRequest> {
        calls.push('retrieve');
        throw new Error('no se debió leer');
      },
      async cancel(): Promise<SpendRequest> {
        throw new Error('no se debió cancelar');
      },
      async list(): Promise<SpendRequest[]> {
        throw new Error('no se debió listar');
      },
    };
    const client = createLinkPayments({ executor: spy });
    await assert.rejects(client.create(sampleInput({ context: 'corto' })), (error: unknown) =>
      isLinkPaymentsError(error, 'context_too_short'),
    );
    assert.deepEqual(calls, []);
    await assert.rejects(client.create(sampleInput({ amountCents: -1 })), (error: unknown) =>
      isLinkPaymentsError(error, 'amount_out_of_range'),
    );
    assert.deepEqual(calls, []);
    assert.equal(client.name, 'link-payments(spy)');
  });

  it('propaga fallos de API con su código, sin falsos negativos ni listas vacías', async () => {
    const client = createLinkPayments({ executor: brokenExecutor() });
    await assert.rejects(client.create(sampleInput()), (error: unknown) => isLinkPaymentsError(error, 'transport'));
    await assert.rejects(client.retrieve('lsrq_1'), (error: unknown) => isLinkPaymentsError(error, 'transport'));
    await assert.rejects(client.waitForApproval('lsrq_1'), (error: unknown) => isLinkPaymentsError(error, 'transport'));
    await assert.rejects(client.cancel('lsrq_1'), (error: unknown) => isLinkPaymentsError(error, 'transport'));
    await assert.rejects(client.list(), (error: unknown) => isLinkPaymentsError(error, 'transport'));
  });

  it('valida ids en todas las operaciones que los aceptan', async () => {
    const client = createLinkPayments({ executor: brokenExecutor() });
    await assert.rejects(client.retrieve('otro'), (error: unknown) => isLinkPaymentsError(error, 'invalid_id'));
    await assert.rejects(client.getCard('otro'), (error: unknown) => isLinkPaymentsError(error, 'invalid_id'));
    await assert.rejects(client.cancel('otro'), (error: unknown) => isLinkPaymentsError(error, 'invalid_id'));
    await assert.rejects(client.waitForApproval('otro'), (error: unknown) => isLinkPaymentsError(error, 'invalid_id'));
  });

  it('una señal cancelada interrumpe la espera con el sleep real', async () => {
    const fake = createFakeLinkPayments(T0);
    const request = await fake.client.create(sampleInput());
    const pending = await fake.executor.retrieve(request.id);
    const executor: SpendRequestExecutor = {
      name: 'pendiente',
      create: async () => pending,
      retrieve: async () => pending,
      cancel: async () => pending,
      list: async () => [pending],
    };
    // Reloj manual para la ventana de aprobación, pero sleep real: así se
    // comprueba que AbortSignal interrumpe la espera de verdad.
    const client = createLinkPayments({ executor, clock: fake.clock.now });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(
      client.waitForApproval(request.id, {
        intervalMs: 60_000,
        timeoutMs: 600_000,
        maxPolls: 100,
        signal: controller.signal,
      }),
      (error: unknown) => isLinkPaymentsError(error, 'aborted'),
    );
  });

  it('helpers de vencimiento usan el reloj inyectable', () => {
    const clock = createManualClock(T0);
    const card: SingleUseCard = {
      number: '4242424242424242',
      cvc: '123',
      expMonth: 12,
      expYear: 2030,
      expiresAt: new Date(T0 + CARD_LIFETIME_MS).toISOString(),
      requestId: 'lsrq_clock',
    };
    assert.equal(isCardExpired(card, clock.now()), false);
    clock.advance(CARD_LIFETIME_MS);
    assert.equal(isCardExpired(card, clock.now()), true);
    assert.throws(
      () => isCardExpired({ ...card, expiresAt: 'no-es-fecha' }, clock.now()),
      (error: unknown) => isLinkPaymentsError(error, 'parse'),
    );
  });

  it('approvalTimeRemainingMs e isApprovalWindowClosed respetan la ventana de 30 min', async () => {
    const clock = createManualClock(T0);
    const fake = createFakeLinkPayments(clock.now());
    const request = await fake.client.create(sampleInput());
    assert.equal(approvalTimeRemainingMs(request, clock.now()), APPROVAL_WINDOW_MS);
    assert.equal(isApprovalWindowClosed(request, clock.now()), false);
    clock.advance(APPROVAL_WINDOW_MS);
    assert.equal(approvalTimeRemainingMs(request, clock.now()), 0);
    assert.equal(isApprovalWindowClosed(request, clock.now()), true);
  });
});
