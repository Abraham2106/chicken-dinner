// Fakes deterministas para tests. El ejecutor en memoria respeta el mismo
// contrato que el del gateway; las acciones `approve`/`decline` representan lo
// que hace el HUMANO en la app de Link, nunca el cliente.
// Exportado como "@chicken-dinner/link-payments/testing".
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS, type Currency } from './constants.ts';
import { LinkPaymentsError } from './errors.ts';
import { createLinkPayments } from './client.ts';
import type {
  CreateSpendRequestInput,
  LinkPayments,
  SingleUseCard,
  SpendRequest,
  SpendRequestExecutor,
  SpendStatus,
} from './types.ts';
import { assertValidCreateInput, assertValidRequestId } from './validation.ts';

export interface ManualClock {
  now(): number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = Date.parse('2026-11-27T12:00:00.000Z')): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

interface Record {
  request: SpendRequest;
  card: SingleUseCard | undefined;
}

export interface MemoryLinkExecutor extends SpendRequestExecutor {
  // Solo el humano (o el test que simula al humano) puede llamar estas.
  approve(id: string): SpendRequest;
  decline(id: string): SpendRequest;
  expire(id: string): SpendRequest;
}

export function createMemoryLinkExecutor(clock: ManualClock, seed = 1): MemoryLinkExecutor {
  const records = new Map<string, Record>();
  let counter = seed;

  function get(id: string): Record {
    const found = records.get(id);
    if (found === undefined) throw new LinkPaymentsError('not_found', `solicitud ${id} inexistente`);
    return found;
  }

  function current(record: Record, includeCard = false): SpendRequest {
    const { request } = record;
    const status: SpendStatus =
      request.status === 'pending_approval' && clock.now() >= Date.parse(request.approvalDeadlineAt)
        ? 'expired'
        : request.status;
    const exposeCard = includeCard && (status === 'approved' || status === 'completed');
    return { ...request, status, card: exposeCard ? record.card : undefined };
  }

  return {
    name: 'memory',

    async create(input: CreateSpendRequestInput): Promise<SpendRequest> {
      assertValidCreateInput(input);
      const id = `lsrq_${counter++}`;
      const createdAt = new Date(clock.now()).toISOString();
      const request: SpendRequest = {
        id,
        status: 'pending_approval',
        rawStatus: 'pending_approval',
        merchant: { ...input.merchant },
        amountCents: input.amountCents,
        currency: input.currency,
        context: input.context,
        test: input.test === true,
        createdAt,
        approvalDeadlineAt: new Date(clock.now() + APPROVAL_WINDOW_MS).toISOString(),
        approvedAt: undefined,
        expiresAt: undefined,
        card: undefined,
      };
      records.set(id, { request, card: undefined });
      return request;
    },

    async retrieve(id: string, options = {}): Promise<SpendRequest> {
      assertValidRequestId(id);
      return current(get(id), options.includeCard === true);
    },

    async cancel(id: string): Promise<SpendRequest> {
      assertValidRequestId(id);
      const record = get(id);
      const request = current(record);
      if (request.status !== 'pending_approval') {
        throw new LinkPaymentsError('conflict', `no se puede cancelar una solicitud ${request.status}`);
      }
      record.request = { ...request, status: 'canceled', rawStatus: 'canceled' };
      return record.request;
    },

    async list(): Promise<SpendRequest[]> {
      return [...records.values()].map((record) => current(record));
    },

    approve(id: string): SpendRequest {
      assertValidRequestId(id);
      const record = get(id);
      const request = current(record);
      if (request.status !== 'pending_approval') {
        throw new LinkPaymentsError('conflict', `no se puede aprobar una solicitud ${request.status}`);
      }
      const approvedAt = new Date(clock.now()).toISOString();
      const card: SingleUseCard = {
        number: '4242424242424242',
        cvc: '123',
        expMonth: 12,
        expYear: 2030,
        expiresAt: new Date(clock.now() + CARD_LIFETIME_MS).toISOString(),
        requestId: id,
      };
      record.request = {
        ...request,
        status: 'approved',
        rawStatus: 'approved',
        approvedAt,
        expiresAt: card.expiresAt,
        card: undefined,
      };
      record.card = card;
      return current(record, true);
    },

    decline(id: string): SpendRequest {
      assertValidRequestId(id);
      const record = get(id);
      const request = current(record);
      if (request.status !== 'pending_approval') {
        throw new LinkPaymentsError('conflict', `no se puede rechazar una solicitud ${request.status}`);
      }
      record.request = { ...request, status: 'declined', rawStatus: 'declined' };
      return record.request;
    },

    expire(id: string): SpendRequest {
      assertValidRequestId(id);
      const record = get(id);
      const request = current(record);
      if (request.status !== 'pending_approval') {
        throw new LinkPaymentsError('conflict', `no se puede vencer una solicitud ${request.status}`);
      }
      record.request = { ...request, status: 'expired', rawStatus: 'expired' };
      return record.request;
    },
  };
}

// El sleep avanza el reloj en lugar de esperar: los tests de aprobación son
// instantáneos y deterministas.
export function createManualSleep(clock: ManualClock): (ms: number) => Promise<void> {
  return async (ms: number): Promise<void> => {
    clock.advance(ms);
  };
}

export function validContext(detail = 'Compra autorizada por el usuario en esta sesión'): string {
  const suffix = ' El contexto cumple el mínimo exigido por Link y describe el propósito de la compra.';
  return `${detail}${suffix.repeat(3)}`.slice(0, 140);
}

export function sampleInput(overrides: Partial<CreateSpendRequestInput> = {}): CreateSpendRequestInput {
  return {
    merchant: { name: 'Stripe Press', url: 'https://press.stripe.com' },
    amountCents: 3500,
    currency: 'usd' as Currency,
    context: validContext(),
    test: true,
    ...overrides,
  };
}

export interface FakeLinkPayments {
  client: LinkPayments;
  executor: MemoryLinkExecutor;
  clock: ManualClock;
  approve(id: string): SpendRequest;
  decline(id: string): SpendRequest;
  expire(id: string): SpendRequest;
}

export function createFakeLinkPayments(start?: number): FakeLinkPayments {
  const clock = createManualClock(start);
  const executor = createMemoryLinkExecutor(clock);
  const client = createLinkPayments({
    executor,
    clock: clock.now,
    sleep: createManualSleep(clock),
    pollIntervalMs: 5_000,
    approvalTimeoutMs: APPROVAL_WINDOW_MS,
  });
  return {
    client,
    executor,
    clock,
    approve: (id: string) => executor.approve(id),
    decline: (id: string) => executor.decline(id),
    expire: (id: string) => executor.expire(id),
  };
}
