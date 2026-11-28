// Normalización de las respuestas HTTP. Una respuesta incompleta o incoherente
// lanza 'parse': nunca se inventa una tarjeta, un monto ni un vencimiento.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS } from '../src/constants.ts';
import { isLinkPaymentsError } from '../src/errors.ts';
import { asBoolean, asNumber, asRecord, asString, normalizeStatus, parseCard, parseSpendRequest, parseSpendRequestList } from '../src/parse.ts';
import { validContext } from '../src/testing.ts';

type JsonRecord = Record<string, unknown>;

function requestPayload(overrides: JsonRecord = {}): JsonRecord {
  return {
    id: 'lsrq_1',
    status: 'pending_approval',
    merchant_name: 'Stripe Press',
    merchant_url: 'https://press.stripe.com',
    amount: 3500,
    currency: 'usd',
    context: validContext(),
    created_at: '2026-11-27T12:00:00.000Z',
    ...overrides,
  };
}

function parseError(run: () => unknown): void {
  assert.throws(run, (error: unknown) => isLinkPaymentsError(error, 'parse'));
}

describe('parse de respuestas', () => {
  it('normaliza alias de estado y conserva el estado crudo', () => {
    assert.equal(normalizeStatus('pending'), 'pending_approval');
    assert.equal(normalizeStatus('awaiting_approval'), 'pending_approval');
    assert.equal(normalizeStatus('authorized'), 'approved');
    assert.equal(normalizeStatus('succeeded'), 'completed');
    assert.equal(normalizeStatus('cancelled'), 'canceled');
    assert.equal(normalizeStatus('denied'), 'declined');
    assert.equal(normalizeStatus('algo_nuevo'), 'unknown');
    const parsed = parseSpendRequest(requestPayload({ status: 'algo_nuevo' }));
    assert.equal(parsed.status, 'unknown');
    assert.equal(parsed.rawStatus, 'algo_nuevo');
  });

  it('deriva la ventana de aprobación de created_at', () => {
    const parsed = parseSpendRequest(requestPayload());
    assert.equal(parsed.id, 'lsrq_1');
    assert.equal(parsed.status, 'pending_approval');
    assert.equal(parsed.amountCents, 3500);
    assert.equal(parsed.currency, 'usd');
    assert.equal(parsed.test, false);
    assert.equal(parsed.card, undefined);
    assert.equal(Date.parse(parsed.approvalDeadlineAt) - Date.parse(parsed.createdAt), APPROVAL_WINDOW_MS);
  });

  it('acepta aliases anidados y el modo de prueba', () => {
    const parsed = parseSpendRequest(
      requestPayload({
        id: undefined,
        spend_request_id: 'lsrq_alias',
        state: 'approved',
        merchant: { name: 'Otra tienda', url: 'https://tienda.test' },
        amount: undefined,
        amount_cents: 1200,
        context: undefined,
        description: validContext('Otro contexto'),
        test_mode: 'true',
        created: '2026-11-27T12:00:00.000Z',
      }),
    );
    assert.equal(parsed.id, 'lsrq_alias');
    assert.equal(parsed.merchant.name, 'Otra tienda');
    assert.equal(parsed.amountCents, 1200);
    assert.equal(parsed.test, true);
  });

  it('deriva el vencimiento de la tarjeta desde approved_at si la API no lo da', () => {
    const approvedAt = '2026-11-27T12:05:00.000Z';
    const parsed = parseSpendRequest(
      requestPayload({
        status: 'approved',
        approved_at: approvedAt,
        card: { number: '4242424242424242', cvc: '123', exp_month: 12, exp_year: 2030 },
      }),
    );
    assert.equal(parsed.status, 'approved');
    assert.equal(parsed.approvedAt, approvedAt);
    assert.notEqual(parsed.card, undefined);
    assert.equal(Date.parse(parsed.card!.expiresAt) - Date.parse(approvedAt), CARD_LIFETIME_MS);
    assert.equal(parsed.expiresAt, parsed.card!.expiresAt);
  });

  it('respeta un expires_at explícito y no inventa fechas inválidas', () => {
    const card = parseCard(
      { number: '1', cvc: '2', exp_month: 1, exp_year: 2030, expires_at: '2026-11-28T00:00:00.000Z' },
      'lsrq_1',
      '2026-11-27T12:05:00.000Z',
    );
    assert.equal(card.expiresAt, '2026-11-28T00:00:00.000Z');
    parseError(() => parseCard({ number: '1', cvc: '2', exp_month: 1, exp_year: 2030 }, 'lsrq_1', 'no-es-fecha'));
    parseError(() => parseCard({ number: '1', cvc: '2', exp_month: 1, exp_year: 2030, approved_at: 'no' }, 'lsrq_1', undefined));
    parseError(() => parseSpendRequest(requestPayload({ created_at: 'no-es-fecha' })));
    parseError(() => parseSpendRequest(requestPayload({ currency: 'eur' })));
    parseError(() => parseSpendRequest(requestPayload({ amount: 0 })));
    parseError(() => parseSpendRequest(requestPayload({ approved_at: 123 })));
  });

  it('distingue lista vacía legítima de respuesta incomprensible', () => {
    assert.deepEqual(parseSpendRequestList([]), []);
    assert.deepEqual(parseSpendRequestList({ data: [] }), []);
    assert.equal(parseSpendRequestList({ items: [requestPayload()] }).length, 1);
    parseError(() => parseSpendRequestList({}));
    parseError(() => parseSpendRequestList('no-lista'));
  });

  it('helpers de campo lanzan parse con entradas inesperadas', () => {
    assert.deepEqual(asRecord({ a: 1 }, 'x'), { a: 1 });
    parseError(() => asRecord([], 'x'));
    parseError(() => asRecord(null, 'x'));
    assert.equal(asString('hola', 'x'), 'hola');
    parseError(() => asString('', 'x'));
    parseError(() => asString(1, 'x'));
    assert.equal(asNumber(1, 'x'), 1);
    parseError(() => asNumber(Number.POSITIVE_INFINITY, 'x'));
    parseError(() => asNumber('1', 'x'));
    assert.equal(asBoolean('true'), true);
    assert.equal(asBoolean(true), true);
    assert.equal(asBoolean('false'), false);
    assert.equal(asBoolean(undefined), false);
  });
});
