// Normalización de respuestas HTTP. La forma exacta del JSON de la API de Link
// no está documentada en las páginas públicas de Fly; se aceptan alias razonables
// y se conserva `rawStatus`. Una respuesta incompleta lanza 'parse': nunca se
// inventa una tarjeta, un monto ni un vencimiento.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS, CURRENCIES, type Currency } from './constants.ts';
import { LinkPaymentsError } from './errors.ts';
import type { SingleUseCard, SpendMerchant, SpendRequest, SpendStatus } from './types.ts';

type JsonRecord = Record<string, unknown>;

const STATUS_ALIASES: Readonly<Record<string, SpendStatus>> = {
  pending: 'pending_approval',
  pending_approval: 'pending_approval',
  awaiting_approval: 'pending_approval',
  requires_approval: 'pending_approval',
  needs_approval: 'pending_approval',
  created: 'pending_approval',
  approved: 'approved',
  authorized: 'approved',
  completed: 'completed',
  succeeded: 'completed',
  declined: 'declined',
  denied: 'declined',
  rejected: 'declined',
  canceled: 'canceled',
  cancelled: 'canceled',
  revoked: 'canceled',
  expired: 'expired',
  failed: 'failed',
};

export function asRecord(value: unknown, context: string): JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new LinkPaymentsError('parse', `${context}: se esperaba un objeto JSON`);
  }
  return value as JsonRecord;
}

export function pick(record: JsonRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

export function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new LinkPaymentsError('parse', `${field} ausente o no es texto`);
  }
  return value;
}

export function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LinkPaymentsError('parse', `${field} ausente o no es número`);
  }
  return value;
}

export function asBoolean(value: unknown): boolean {
  return value === true || value === 'true';
}

export function normalizeStatus(raw: string): SpendStatus {
  return STATUS_ALIASES[raw.toLowerCase()] ?? 'unknown';
}

function optionalDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length === 0) {
    throw new LinkPaymentsError('parse', `${field} no es texto`);
  }
  if (Number.isNaN(Date.parse(value))) {
    throw new LinkPaymentsError('parse', `${field} no es una fecha válida`);
  }
  return value;
}

function parseMerchant(raw: JsonRecord): SpendMerchant {
  const nested = pick(raw, ['merchant']);
  if (nested !== undefined) {
    const merchant = asRecord(nested, 'merchant');
    return {
      name: asString(pick(merchant, ['name', 'merchant_name']), 'merchant.name'),
      url: asString(pick(merchant, ['url', 'merchant_url', 'website']), 'merchant.url'),
    };
  }
  return {
    name: asString(pick(raw, ['merchant_name', 'merchantName']), 'merchant_name'),
    url: asString(pick(raw, ['merchant_url', 'merchantUrl']), 'merchant_url'),
  };
}

export function parseCard(raw: unknown, requestId: string, approvedAt: string | undefined): SingleUseCard {
  const card = asRecord(raw, 'card');
  const expiresAtRaw = pick(card, ['expires_at', 'expiresAt', 'card_expires_at']);
  // Nunca se inventa un vencimiento: si la API no lo da, se deriva de la
  // aprobación (12 h), y si tampoco está, es un error de parseo.
  const base = approvedAt ?? asString(pick(card, ['approved_at', 'approvedAt']), 'card.approved_at');
  const baseMs = Date.parse(base);
  if (Number.isNaN(baseMs)) {
    throw new LinkPaymentsError('parse', 'card.approved_at no es una fecha válida');
  }
  const expiresAt =
    typeof expiresAtRaw === 'string' && expiresAtRaw.length > 0
      ? expiresAtRaw
      : new Date(baseMs + CARD_LIFETIME_MS).toISOString();
  if (Number.isNaN(Date.parse(expiresAt))) {
    throw new LinkPaymentsError('parse', 'card.expires_at no es una fecha válida');
  }
  return {
    number: asString(pick(card, ['number', 'card_number', 'pan']), 'card.number'),
    cvc: asString(pick(card, ['cvc', 'cvv', 'security_code']), 'card.cvc'),
    expMonth: asNumber(pick(card, ['exp_month', 'expMonth']), 'card.exp_month'),
    expYear: asNumber(pick(card, ['exp_year', 'expYear']), 'card.exp_year'),
    expiresAt,
    requestId,
  };
}

export function parseSpendRequest(raw: unknown): SpendRequest {
  const record = asRecord(raw, 'spend_request');
  const id = asString(pick(record, ['id', 'spend_request_id']), 'id');
  const rawStatus = asString(pick(record, ['status', 'state']), 'status');
  const createdAt = asString(pick(record, ['created_at', 'createdAt', 'created']), 'created_at');
  if (Number.isNaN(Date.parse(createdAt))) {
    throw new LinkPaymentsError('parse', 'created_at no es una fecha válida');
  }
  const approvedAt = optionalDate(pick(record, ['approved_at', 'approvedAt']), 'approved_at');
  const expiresAt = optionalDate(pick(record, ['expires_at', 'expiresAt', 'card_expires_at']), 'expires_at');
  const cardRaw = pick(record, ['card', 'card_details', 'cardDetails']);
  const card = cardRaw === undefined ? undefined : parseCard(cardRaw, id, approvedAt);
  const currencyRaw = asString(pick(record, ['currency']), 'currency').toLowerCase();
  if (!(CURRENCIES as readonly string[]).includes(currencyRaw)) {
    throw new LinkPaymentsError('parse', `currency desconocida en la respuesta: ${currencyRaw}`);
  }
  const currency = currencyRaw as Currency;
  const amountCents = asNumber(pick(record, ['amount', 'amount_cents', 'amountCents']), 'amount');
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new LinkPaymentsError('parse', 'amount debe ser un entero positivo');
  }
  return {
    id,
    status: normalizeStatus(rawStatus),
    rawStatus,
    merchant: parseMerchant(record),
    amountCents,
    currency,
    context: asString(pick(record, ['context', 'description']), 'context'),
    test: asBoolean(pick(record, ['test', 'test_mode', 'testMode'])),
    createdAt,
    approvalDeadlineAt: new Date(Date.parse(createdAt) + APPROVAL_WINDOW_MS).toISOString(),
    approvedAt,
    expiresAt: card?.expiresAt ?? expiresAt,
    card,
  };
}

export function parseSpendRequestList(raw: unknown): SpendRequest[] {
  if (Array.isArray(raw)) return raw.map(parseSpendRequest);
  const record = asRecord(raw, 'lista de solicitudes');
  for (const key of ['data', 'items', 'spend_requests', 'results'] as const) {
    const value = record[key];
    if (Array.isArray(value)) return value.map(parseSpendRequest);
  }
  // Una lista vacía legítima es distinta de una respuesta incomprensible.
  throw new LinkPaymentsError('parse', 'la respuesta de listado no contiene una lista');
}
