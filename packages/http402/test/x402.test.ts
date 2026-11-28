import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { decodeX402Challenge, validateX402Challenge, x402ToRequests } from '../src/x402.ts';
import { x402RequiredHeader } from '../src/testing.ts';

const OFERTA = {
  scheme: 'exact',
  network: 'eip155:8453',
  asset: 'USDC',
  amount: '5000000',
  payTo: '0xpayee',
  description: 'Prepaid token',
};

describe('parseo x402', () => {
  it('decodifica la cabecera PAYMENT-REQUIRED documentada', () => {
    const challenge = decodeX402Challenge(x402RequiredHeader([OFERTA]));
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.accepts.length, 1);
    assert.equal(challenge.accepts[0]?.scheme, 'exact');
    assert.equal(challenge.accepts[0]?.network, 'eip155:8453');
    assert.equal(challenge.accepts[0]?.amount, '5000000');
    assert.equal(challenge.accepts[0]?.payTo, '0xpayee');
  });

  it('normaliza cada oferta a una petición de pago legible', () => {
    const challenge = decodeX402Challenge(x402RequiredHeader([OFERTA]));
    const requests = x402ToRequests(challenge, { targetUrl: 'https://agi.apify.com/prepaid' });
    const first = requests[0];
    assert.equal(requests.length, 1);
    assert.equal(first?.scheme, 'x402');
    assert.equal(first?.schemeName, 'exact');
    assert.equal(first?.amountMinor, 5_000_000n);
    assert.equal(first?.currency, 'USDC');
    assert.equal(first?.decimals, 6);
    assert.equal(first?.payee, '0xpayee');
    assert.equal(first?.network, 'eip155:8453');
    assert.equal(first?.asset, 'USDC');
    assert.equal(first?.resourceUrl, 'https://agi.apify.com/prepaid');
    assert.match(first?.reason ?? '', /5\.000000 USDC/);
    assert.match(first?.reason ?? '', /eip155:8453/);
  });

  it('usa el host como destinatario cuando la oferta no trae payTo', () => {
    const challenge = validateX402Challenge({
      x402Version: 2,
      accepts: [{ scheme: 'exact', network: 'solana:mainnet', asset: 'USDC', amount: '1000000' }],
    });
    const requests = x402ToRequests(challenge, { targetUrl: 'https://agi.apify.com/prepaid' });
    assert.equal(requests[0]?.payee, 'agi.apify.com');
    assert.equal(requests[0]?.amountMinor, 1_000_000n);
  });

  it('permite configurar los decimales del importe', () => {
    const challenge = validateX402Challenge({
      x402Version: 2,
      accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: 'USDC', amount: '500' }],
    });
    const requests = x402ToRequests(challenge, { x402Decimals: 2 });
    assert.match(requests[0]?.reason ?? '', /5\.00 USDC/);
  });

  it('un desafío malformado lanza un error tipado, nunca una lista vacía', () => {
    const malformed: unknown[] = [
      '!!!',
      Buffer.from('{"x402Version":2,"accepts":[]}', 'utf8').toString('base64'),
      Buffer.from('{"x402Version":0,"accepts":[{}]}', 'utf8').toString('base64'),
      Buffer.from('{"x402Version":2,"accepts":[{"scheme":"exact"}]}', 'utf8').toString('base64'),
      Buffer.from('{"x402Version":2,"accepts":[{"scheme":"exact","network":"n","asset":"a","amount":"-1"}]}', 'utf8').toString('base64'),
    ];
    for (const value of malformed) {
      assert.throws(
        () => decodeX402Challenge(value),
        (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
      );
    }
  });

  it('rechaza decimales fuera de rango', () => {
    const challenge = validateX402Challenge({
      x402Version: 2,
      accepts: [{ scheme: 'exact', network: 'n', asset: 'USDC', amount: '1' }],
    });
    assert.throws(
      () => x402ToRequests(challenge, { x402Decimals: -1 }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_option',
    );
  });
});
