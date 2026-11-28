// Suite de contrato del puerto SpendRequestExecutor. Todo adapter debe pasarla:
// el ejecutor en memoria y el del gateway contra servidor HTTP falso.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS } from '../src/constants.ts';
import { isLinkPaymentsError, type LinkErrorCode } from '../src/errors.ts';
import type { SpendRequestExecutor } from '../src/types.ts';
import { sampleInput, type ManualClock } from '../src/testing.ts';

export interface ContractFixture {
  executor: SpendRequestExecutor;
  // Acción del humano en la app de Link, simulada por el test.
  approve(id: string): void;
  decline(id: string): void;
  // Solo en fakes con reloj manual; si no está, se omite la prueba de vencimiento.
  clock?: ManualClock;
  teardown(): Promise<void>;
}

export type ContractFactory = () => Promise<ContractFixture>;

async function expectCode(promise: Promise<unknown>, code: LinkErrorCode): Promise<void> {
  await assert.rejects(promise, (error: unknown) => isLinkPaymentsError(error, code));
}

export function runLinkContract(label: string, make: ContractFactory): void {
  describe(`contrato SpendRequestExecutor: ${label}`, () => {
    async function withFixture(run: (fixture: ContractFixture) => Promise<void>): Promise<void> {
      const fixture = await make();
      try {
        await run(fixture);
      } finally {
        await fixture.teardown();
      }
    }

    it('crea una solicitud pendiente con ventana de aprobación de 30 min', () =>
      withFixture(async ({ executor }) => {
        const request = await executor.create(sampleInput());
        assert.match(request.id, /^lsrq_/);
        assert.equal(request.status, 'pending_approval');
        assert.equal(request.merchant.name, 'Stripe Press');
        assert.equal(request.amountCents, 3500);
        assert.equal(request.currency, 'usd');
        assert.ok(request.context.length >= 100);
        assert.equal(Date.parse(request.approvalDeadlineAt) - Date.parse(request.createdAt), APPROVAL_WINDOW_MS);
        assert.equal(request.card, undefined);
      }));

    it('rechaza contexto corto, monto fuera de rango y moneda no soportada', () =>
      withFixture(async ({ executor }) => {
        await expectCode(executor.create(sampleInput({ context: 'corto' })), 'context_too_short');
        await expectCode(executor.create(sampleInput({ amountCents: 50_001 })), 'amount_out_of_range');
        await expectCode(executor.create(sampleInput({ amountCents: 0 })), 'amount_out_of_range');
        await expectCode(executor.create(sampleInput({ currency: 'eur' as 'usd' })), 'invalid_currency');
        await expectCode(executor.create(sampleInput({ merchant: { name: '', url: 'https://x.test' } })), 'invalid_merchant');
      }));

    it('lee el estado y lista las solicitudes creadas', () =>
      withFixture(async ({ executor }) => {
        const a = await executor.create(sampleInput());
        const b = await executor.create(sampleInput({ amountCents: 1000 }));
        const got = await executor.retrieve(a.id);
        assert.equal(got.id, a.id);
        assert.equal(got.status, 'pending_approval');
        assert.equal((await executor.list()).length, 2);
        assert.equal(b.amountCents, 1000);
      }));

    it('no expone la tarjeta antes de la aprobación humana', () =>
      withFixture(async ({ executor, approve }) => {
        const request = await executor.create(sampleInput());
        const before = await executor.retrieve(request.id, { includeCard: true });
        assert.equal(before.card, undefined);
        approve(request.id);
        const after = await executor.retrieve(request.id, { includeCard: true });
        assert.equal(after.status, 'approved');
        assert.notEqual(after.card, undefined);
        assert.equal(Date.parse(after.card!.expiresAt) - Date.parse(after.approvedAt!), CARD_LIFETIME_MS);
      }));

    it('rechaza y cancela con estados terminales', () =>
      withFixture(async ({ executor, decline }) => {
        const a = await executor.create(sampleInput());
        const b = await executor.create(sampleInput());
        decline(a.id);
        assert.equal((await executor.retrieve(a.id)).status, 'declined');
        assert.equal((await executor.cancel(b.id)).status, 'canceled');
        assert.equal((await executor.retrieve(b.id)).status, 'canceled');
      }));

    it('un id inexistente o mal formado es error, no una lista vacía ni false', () =>
      withFixture(async ({ executor }) => {
        await expectCode(executor.retrieve('lsrq_inexistente'), 'not_found');
        await expectCode(executor.retrieve('otro'), 'invalid_id');
        await expectCode(executor.cancel('lsrq_inexistente'), 'not_found');
      }));

    it('el estado expira al agotarse los 30 minutos de aprobación', () =>
      withFixture(async ({ executor, clock }) => {
        if (clock === undefined) return;
        const request = await executor.create(sampleInput());
        clock.advance(APPROVAL_WINDOW_MS + 1);
        assert.equal((await executor.retrieve(request.id)).status, 'expired');
      }));
  });
}
