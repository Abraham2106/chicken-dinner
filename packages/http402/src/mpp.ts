// Parseo del desafío MPP de Fly.io y construcción de la petición de créditos.
// Referencias oficiales leídas antes de implementar:
//  - https://fly.io/api/v1/mpp/openapi.json
//  - https://fly.io/agent-ready.md (sección "Add credit with Link")
// El openapi documenta offers.amount en centavos ("500" = $5.00), la cabecera
// WWW-Authenticate: Payment para el desafío y Payment-Authorization para reintentar.
// Un 500 significa que Fly.io no pudo confirmar el pago: no se pagará de nuevo.

import { Http402Error } from './errors.ts';
import { formatAmount, normalizeCurrency, parseMinorAmount } from './money.ts';
import { hostOf, isRecord, optionalString, readString, tryBase64Json } from './util.ts';
import { resolveEndpoint } from './transport.ts';
import type { HttpRequest, RemoteAuth } from './transport.ts';
import type { ParseOptions, PaymentRequest } from './types.ts';

export const MPP_AUTH_HEADER = 'www-authenticate';
export const MPP_AUTHORIZATION_HEADER = 'Payment-Authorization';
export const MPP_CREDITS_PATH = '/api/v1/mpp/credits';
export const MPP_AMOUNTS = ['5', '10', '25', '50', '100'] as const;
export type MppAmount = (typeof MPP_AMOUNTS)[number];

export interface MppOffer {
  readonly amount: string;
  readonly currency: string;
  readonly description: string;
  readonly intent?: string | null;
  readonly method?: string | null;
}

export interface MppChallenge {
  readonly realm: string | null;
  readonly offers: readonly MppOffer[];
}

export interface MppCreditsRequestOptions {
  readonly auth: RemoteAuth;
  readonly orgSlug: string;
  readonly amount: string;
}

export function decodeMppAuthenticate(headerValue: string): MppChallenge {
  const match = /^\s*Payment(?:\s+([\s\S]*))?$/i.exec(headerValue);
  if (match === null) throw new Http402Error('invalid_challenge', 'WWW-Authenticate no usa el esquema Payment');
  const rest = (match[1] ?? '').trim();
  if (rest.length === 0) throw new Http402Error('invalid_challenge', 'el desafío MPP está vacío');

  const direct = tryBase64Json(rest);
  if (direct !== null) return validateMppChallenge(direct);

  const params = parseAuthParams(rest);
  const realm = params['realm'] ?? null;
  const embedded = params['challenge'] ?? params['payment'] ?? params['data'];
  if (embedded !== undefined) {
    const fromBase64 = tryBase64Json(embedded);
    if (fromBase64 !== null) return validateMppChallenge(fromBase64, realm);
    const fromJson = tryJsonObject(embedded);
    if (fromJson !== null) return validateMppChallenge(fromJson, realm);
  }
  const amount = params['amount'];
  const currency = params['currency'];
  if (amount === undefined || currency === undefined) {
    throw new Http402Error('invalid_challenge', 'el desafío MPP no trae importe y moneda');
  }
  return validateMppChallenge(
    {
      offers: [
        {
          amount,
          currency,
          ...(params['description'] === undefined ? {} : { description: params['description'] }),
          ...(params['intent'] === undefined ? {} : { intent: params['intent'] }),
          ...(params['method'] === undefined ? {} : { method: params['method'] }),
        },
      ],
    },
    realm,
  );
}

export function validateMppChallenge(value: unknown, realmOverride?: string | null): MppChallenge {
  if (!isRecord(value)) throw new Http402Error('invalid_challenge', 'el desafío MPP no es un objeto');
  const realm = realmOverride !== undefined ? realmOverride : optionalString(value, 'realm');
  const rawOffers = value['offers'];
  let list: unknown[];
  if (rawOffers === undefined) {
    list = [value];
  } else if (Array.isArray(rawOffers) && rawOffers.length > 0) {
    list = rawOffers;
  } else {
    throw new Http402Error('invalid_challenge', 'el desafío MPP no ofrece métodos de pago');
  }
  return { realm, offers: list.map((offer, index) => parseOffer(offer, index)) };
}

export function mppToRequests(challenge: MppChallenge, options: ParseOptions = {}): PaymentRequest[] {
  const decimals = 2;
  const host = hostOf(options.targetUrl);
  return challenge.offers.map((offer, index): PaymentRequest => {
    const amountMinor = parseMinorAmount(offer.amount);
    const currency = normalizeCurrency(offer.currency);
    const payee = challenge.realm ?? host ?? 'fly.io';
    return {
      scheme: 'mpp',
      schemeName: offer.method ?? 'stripe',
      amountMinor,
      currency,
      decimals,
      payee,
      reason: `Recarga de crédito: ${offer.description} · ${formatAmount(amountMinor, decimals)} ${currency} a ${payee}`,
      network: null,
      asset: null,
      resourceUrl: options.targetUrl ?? '',
      offerIndex: index,
    };
  });
}

export function buildMppCreditsRequest(options: MppCreditsRequestOptions): HttpRequest {
  if (!MPP_AMOUNTS.includes(options.amount as MppAmount)) {
    throw new Http402Error('invalid_option', 'amount debe ser 5, 10, 25, 50 o 100');
  }
  if (options.orgSlug.trim().length === 0) throw new Http402Error('invalid_option', 'orgSlug no puede estar vacío');
  const endpoint = resolveEndpoint(options.auth);
  return {
    method: 'POST' as const,
    url: `${endpoint.baseUrl}${MPP_CREDITS_PATH}`,
    headers: { ...endpoint.headers },
    body: JSON.stringify({ org_slug: options.orgSlug, amount: options.amount }),
  };
}

function parseOffer(value: unknown, index: number): MppOffer {
  const where = `oferta MPP ${index}`;
  if (!isRecord(value)) throw new Http402Error('invalid_challenge', `${where} no es un objeto`);
  const amount = readString(value, 'amount', where);
  const currency = readString(value, 'currency', where);
  parseMinorAmount(amount);
  return {
    amount,
    currency,
    description: optionalString(value, 'description') ?? `Añadir crédito ${amount} ${currency}`,
    intent: optionalString(value, 'intent') ?? 'charge',
    method: optionalString(value, 'method') ?? 'stripe',
  };
}

function parseAuthParams(input: string): Record<string, string> {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of input) {
    if (char === '"') {
      quoted = !quoted;
      current += char;
    } else if (char === ',' && !quoted) {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim().length > 0) parts.push(current.trim());
  const result: Record<string, string> = {};
  for (const part of parts) {
    const equals = part.indexOf('=');
    if (equals <= 0) continue;
    const key = part.slice(0, equals).trim().toLowerCase();
    let value = part.slice(equals + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/""/g, '"');
    }
    if (key.length > 0) result[key] = value;
  }
  return result;
}

function tryJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
