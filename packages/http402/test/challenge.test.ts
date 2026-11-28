import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { parsePaymentChallenge } from '../src/challenge.ts';
import { mppAuthenticateHeader, x402RequiredHeader } from '../src/testing.ts';

const OFERTA_X402 = {
  scheme: 'exact',
  network: 'eip155:8453',
  asset: 'USDC',
  amount: '1000000',
};

const OFERTA_MPP = {
  amount: '500',
  currency: 'usd',
  description: 'Add $5 of credit',
};

describe('parsePaymentChallenge', () => {
  it('reconoce x402 por la cabecera PAYMENT-REQUIRED', () => {
    const parsed = parsePaymentChallenge(
      { status: 402, body: '', headers: { 'payment-required': x402RequiredHeader([OFERTA_X402]) } },
      { targetUrl: 'https://agi.apify.com/token' },
    );
    assert.equal(parsed.scheme, 'x402');
    assert.equal(parsed.requests[0]?.amountMinor, 1_000_000n);
    assert.equal(parsed.requests[0]?.resourceUrl, 'https://agi.apify.com/token');
  });

  it('reconoce MPP por WWW-Authenticate: Payment', () => {
    const parsed = parsePaymentChallenge(
      { status: 402, body: '', headers: { 'WWW-Authenticate': mppAuthenticateHeader([OFERTA_MPP]) } },
      { targetUrl: 'https://fly.io/api/v1/mpp/credits' },
    );
    assert.equal(parsed.scheme, 'mpp');
    assert.equal(parsed.requests[0]?.amountMinor, 500n);
    assert.equal(parsed.requests[0]?.payee, 'fly.io');
  });

  it('reconoce x402 en el cuerpo cuando no hay cabecera', () => {
    const parsed = parsePaymentChallenge({
      status: 402,
      body: JSON.stringify({ x402Version: 2, accepts: [OFERTA_X402] }),
      headers: {},
    });
    assert.equal(parsed.scheme, 'x402');
    assert.equal(parsed.requests[0]?.schemeName, 'exact');
  });

  it('reconoce MPP en el cuerpo mediante x-payment-info', () => {
    const parsed = parsePaymentChallenge({
      status: 402,
      body: JSON.stringify({ 'x-payment-info': { offers: [OFERTA_MPP], realm: 'fly.io' } }),
      headers: {},
    });
    assert.equal(parsed.scheme, 'mpp');
    assert.equal(parsed.requests[0]?.amountMinor, 500n);
    assert.equal(parsed.requests[0]?.currency, 'USD');
  });

  it('un 402 sin desafío lanza unsupported_scheme', () => {
    assert.throws(
      () => parsePaymentChallenge({ status: 402, body: '{"error":"paga"}', headers: {} }),
      (error: unknown) => error instanceof Http402Error && error.code === 'unsupported_scheme',
    );
  });

  it('una respuesta que no es 402 lanza invalid_challenge', () => {
    assert.throws(
      () => parsePaymentChallenge({ status: 200, body: 'ok', headers: {} }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge' && error.status === 200,
    );
  });

  it('un desafío corrupto lanza invalid_challenge en vez de devolver una lista vacía', () => {
    assert.throws(
      () => parsePaymentChallenge({ status: 402, body: '', headers: { 'payment-required': 'not-base64-json' } }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
    );
  });
});
