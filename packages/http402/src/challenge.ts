// Unifica los dos formatos de desafío en una sola lectura de la respuesta 402.
import { Http402Error } from './errors.ts';
import { isRecord } from './util.ts';
import { getHeader } from './transport.ts';
import type { HttpResponse } from './transport.ts';
import { X402_REQUIRED_HEADER, decodeX402Challenge, validateX402Challenge, x402ToRequests } from './x402.ts';
import { MPP_AUTH_HEADER, decodeMppAuthenticate, validateMppChallenge, mppToRequests } from './mpp.ts';
import type { ParsedChallenge, ParseOptions } from './types.ts';

export function parsePaymentChallenge(response: HttpResponse, options: ParseOptions = {}): ParsedChallenge {
  if (response.status !== 402) {
    throw new Http402Error('invalid_challenge', `se esperaba una respuesta 402, se recibió ${response.status}`, {
      status: response.status,
    });
  }

  const required = getHeader(response, X402_REQUIRED_HEADER);
  if (required !== null) {
    return { scheme: 'x402', requests: x402ToRequests(decodeX402Challenge(required), options) };
  }

  const authenticate = getHeader(response, MPP_AUTH_HEADER);
  if (authenticate !== null && /\bPayment\b/i.test(authenticate)) {
    return { scheme: 'mpp', requests: mppToRequests(decodeMppAuthenticate(authenticate), options) };
  }

  const body = tryRecord(response.body);
  if (body !== null) {
    if (body['x402Version'] !== undefined && body['accepts'] !== undefined) {
      return { scheme: 'x402', requests: x402ToRequests(validateX402Challenge(body), options) };
    }
    const paymentInfo = body['x-payment-info'];
    const source = isRecord(paymentInfo) ? paymentInfo : body;
    if (source['offers'] !== undefined) {
      return { scheme: 'mpp', requests: mppToRequests(validateMppChallenge(source), options) };
    }
  }

  throw new Http402Error('unsupported_scheme', 'la respuesta 402 no contiene un desafío x402 ni MPP reconocible', { status: 402 });
}

function tryRecord(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
