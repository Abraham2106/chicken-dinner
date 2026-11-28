// Parseo del desafío x402 v2 (cabecera PAYMENT-REQUIRED en base64).
// Referencias oficiales leídas antes de implementar:
//  - https://docs.apify.com/integrations/x402
//  - https://blog.apify.com/introducing-x402-agentic-payments/
//  - https://www.x402.org/
// El importe "5000000" del ejemplo oficial equivale a 5 USDC (6 decimales).

import { Http402Error } from './errors.ts';
import { formatAmount, normalizeCurrency, parseMinorAmount } from './money.ts';
import { decodeBase64Json, hostOf, isRecord, optionalString, readString } from './util.ts';
import type { ParseOptions, PaymentRequest } from './types.ts';

export const X402_REQUIRED_HEADER = 'payment-required';
export const X402_SIGNATURE_HEADER = 'PAYMENT-SIGNATURE';

export interface X402Offer {
  readonly scheme: string;
  readonly network: string;
  readonly asset: string;
  readonly amount: string;
  readonly payTo?: string | null;
  readonly description?: string | null;
}

export interface X402Challenge {
  readonly x402Version: number;
  readonly accepts: readonly X402Offer[];
}

export function decodeX402Challenge(headerValue: unknown): X402Challenge {
  if (typeof headerValue !== 'string' || headerValue.trim().length === 0) {
    throw new Http402Error('invalid_challenge', 'la cabecera PAYMENT-REQUIRED no es texto');
  }
  return validateX402Challenge(decodeBase64Json(headerValue));
}

export function validateX402Challenge(value: unknown): X402Challenge {
  if (!isRecord(value)) throw new Http402Error('invalid_challenge', 'el desafío x402 no es un objeto');
  const version = value['x402Version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new Http402Error('invalid_challenge', 'x402Version no es un entero positivo');
  }
  const accepts = value['accepts'];
  if (!Array.isArray(accepts) || accepts.length === 0) {
    throw new Http402Error('invalid_challenge', 'el desafío x402 no ofrece métodos de pago');
  }
  return { x402Version: version, accepts: accepts.map((offer, index) => parseOffer(offer, index)) };
}

export function x402ToRequests(challenge: X402Challenge, options: ParseOptions = {}): PaymentRequest[] {
  const decimals = options.x402Decimals ?? 6;
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Http402Error('invalid_option', 'x402Decimals fuera de rango');
  }
  const host = hostOf(options.targetUrl);
  return challenge.accepts.map((offer, index): PaymentRequest => {
    const amountMinor = parseMinorAmount(offer.amount);
    const currency = normalizeCurrency(offer.asset);
    const payee = offer.payTo ?? host ?? 'servidor x402';
    const detail = offer.description ?? '';
    const description = detail.length === 0 ? '' : ` · ${detail}`;
    return {
      scheme: 'x402',
      schemeName: offer.scheme,
      amountMinor,
      currency,
      decimals,
      payee,
      reason: `Pago x402 · esquema ${offer.scheme} · red ${offer.network}${description} · ${formatAmount(amountMinor, decimals)} ${currency} a ${payee}`,
      network: offer.network,
      asset: offer.asset,
      resourceUrl: options.targetUrl ?? '',
      offerIndex: index,
    };
  });
}

function parseOffer(value: unknown, index: number): X402Offer {
  const where = `oferta x402 ${index}`;
  if (!isRecord(value)) throw new Http402Error('invalid_challenge', `${where} no es un objeto`);
  const scheme = readString(value, 'scheme', where);
  const network = readString(value, 'network', where);
  const asset = readString(value, 'asset', where);
  const amount = readString(value, 'amount', where);
  parseMinorAmount(amount);
  return {
    scheme,
    network,
    asset,
    amount,
    payTo: optionalString(value, 'payTo'),
    description: optionalString(value, 'description'),
  };
}
