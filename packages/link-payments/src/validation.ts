// Validación de la solicitud antes de enviarla. El contexto se valida en el
// cliente, no se "rellena": un contexto corto es un error, nunca una compra.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import {
  CURRENCIES,
  MAX_AMOUNT_CENTS,
  MIN_CONTEXT_LENGTH,
  REQUEST_ID_PREFIX,
  SUPPORTED_REGIONS,
  type Currency,
  type Region,
} from './constants.ts';
import { LinkPaymentsError } from './errors.ts';
import type { CreateSpendRequestInput, SpendMerchant } from './types.ts';

export function assertValidContext(context: string): void {
  if (typeof context !== 'string') {
    throw new LinkPaymentsError('context_too_short', 'context debe ser texto');
  }
  const length = context.trim().length;
  if (length < MIN_CONTEXT_LENGTH) {
    throw new LinkPaymentsError(
      'context_too_short',
      `context tiene ${length} caracteres; se requieren al menos ${MIN_CONTEXT_LENGTH}`,
    );
  }
}

export function assertValidAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new LinkPaymentsError('amount_out_of_range', 'amountCents debe ser un entero positivo');
  }
  if (amountCents > MAX_AMOUNT_CENTS) {
    throw new LinkPaymentsError(
      'amount_out_of_range',
      `amountCents ${amountCents} supera el máximo por solicitud de ${MAX_AMOUNT_CENTS}`,
    );
  }
}

export function assertValidCurrency(currency: string): asserts currency is Currency {
  if (!(CURRENCIES as readonly string[]).includes(currency)) {
    throw new LinkPaymentsError('invalid_currency', `moneda no soportada: ${currency}`);
  }
}

export function assertSupportedRegion(region: string): asserts region is Region {
  if (!(SUPPORTED_REGIONS as readonly string[]).includes(region)) {
    throw new LinkPaymentsError(
      'unsupported_region',
      `región ${region} no soportada; Link Agent Payments solo opera en EE. UU. y Canadá`,
    );
  }
}

export function assertValidMerchant(merchant: SpendMerchant): void {
  if (merchant === null || typeof merchant !== 'object') {
    throw new LinkPaymentsError('invalid_merchant', 'merchant debe ser un objeto');
  }
  if (typeof merchant.name !== 'string' || merchant.name.trim().length === 0) {
    throw new LinkPaymentsError('invalid_merchant', 'merchant.name no puede estar vacío');
  }
  if (typeof merchant.url !== 'string' || merchant.url.trim().length === 0) {
    throw new LinkPaymentsError('invalid_merchant', 'merchant.url no puede estar vacío');
  }
  let parsed: URL;
  try {
    parsed = new URL(merchant.url);
  } catch {
    throw new LinkPaymentsError('invalid_merchant', 'merchant.url no es una URL válida');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new LinkPaymentsError('invalid_merchant', 'merchant.url debe ser http o https');
  }
}

export function assertValidRequestId(id: string): void {
  if (typeof id !== 'string' || !id.startsWith(REQUEST_ID_PREFIX) || id.length <= REQUEST_ID_PREFIX.length) {
    throw new LinkPaymentsError('invalid_id', `id de solicitud inválido; debe empezar por ${REQUEST_ID_PREFIX}`);
  }
  if (/[^A-Za-z0-9_]/.test(id)) {
    throw new LinkPaymentsError('invalid_id', 'id de solicitud con caracteres inesperados');
  }
}

export function assertValidConnectionId(connectionId: string): void {
  if (typeof connectionId !== 'string' || connectionId.trim().length === 0) {
    throw new LinkPaymentsError('invalid_request', 'connectionId no puede estar vacío');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(connectionId)) {
    throw new LinkPaymentsError('invalid_request', 'connectionId contiene caracteres no permitidos');
  }
}

export function assertValidCreateInput(input: CreateSpendRequestInput): void {
  if (input === null || typeof input !== 'object') {
    throw new LinkPaymentsError('invalid_request', 'la solicitud debe ser un objeto');
  }
  assertValidMerchant(input.merchant);
  assertValidAmount(input.amountCents);
  assertValidCurrency(input.currency);
  assertValidContext(input.context);
  if (input.region !== undefined) assertSupportedRegion(input.region);
}
