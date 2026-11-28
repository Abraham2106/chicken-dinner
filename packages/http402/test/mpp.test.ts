import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Http402Error } from '../src/errors.ts';
import { SPRITES_GATEWAY_BASE } from '../src/transport.ts';
import {
  MPP_AMOUNTS,
  buildMppCreditsRequest,
  decodeMppAuthenticate,
  mppToRequests,
  validateMppChallenge,
} from '../src/mpp.ts';
import { mppAuthenticateHeader } from '../src/testing.ts';

const OFERTA = {
  amount: '500',
  currency: 'usd',
  description: 'Add $5 of credit to a Fly.io org',
  intent: 'charge',
  method: 'stripe',
};

describe('parseo MPP', () => {
  it('decodifica un WWW-Authenticate: Payment documentado', () => {
    const challenge = decodeMppAuthenticate(mppAuthenticateHeader([OFERTA], 'fly.io'));
    assert.equal(challenge.realm, 'fly.io');
    assert.equal(challenge.offers.length, 1);
    assert.equal(challenge.offers[0]?.amount, '500');
    assert.equal(challenge.offers[0]?.currency, 'usd');
    assert.equal(challenge.offers[0]?.description, OFERTA.description);
    assert.equal(challenge.offers[0]?.intent, 'charge');
    assert.equal(challenge.offers[0]?.method, 'stripe');
  });

  it('normaliza la oferta a una petición de pago en centavos', () => {
    const challenge = decodeMppAuthenticate(mppAuthenticateHeader([OFERTA], 'fly.io'));
    const requests = mppToRequests(challenge, { targetUrl: 'https://fly.io/api/v1/mpp/credits' });
    const first = requests[0];
    assert.equal(first?.scheme, 'mpp');
    assert.equal(first?.amountMinor, 500n);
    assert.equal(first?.currency, 'USD');
    assert.equal(first?.decimals, 2);
    assert.equal(first?.payee, 'fly.io');
    assert.equal(first?.resourceUrl, 'https://fly.io/api/v1/mpp/credits');
    assert.match(first?.reason ?? '', /5\.00 USD/);
  });

  it('acepta el estilo de parámetros de WWW-Authenticate', () => {
    const challenge = decodeMppAuthenticate(
      'Payment realm="fly.io", amount="1000", currency="usd", description="Add $10 of credit"',
    );
    assert.equal(challenge.realm, 'fly.io');
    assert.equal(challenge.offers[0]?.amount, '1000');
    assert.equal(challenge.offers[0]?.description, 'Add $10 of credit');
    assert.equal(challenge.offers[0]?.intent, 'charge');
    assert.equal(challenge.offers[0]?.method, 'stripe');
  });

  it('acepta un objeto JSON incrustado en el parámetro challenge', () => {
    const embedded = Buffer.from(JSON.stringify({ offers: [OFERTA] }), 'utf8').toString('base64');
    const challenge = decodeMppAuthenticate(`Payment realm="fly.io", challenge="${embedded}"`);
    assert.equal(challenge.realm, 'fly.io');
    assert.equal(challenge.offers[0]?.amount, '500');
  });

  it('un desafío malformado lanza un error tipado', () => {
    const malformed = [
      'Basic abc',
      'Payment',
      'Payment realm="fly.io"',
      'Payment %%%',
      'Payment realm="x", amount="-5", currency="usd"',
    ];
    for (const value of malformed) {
      assert.throws(
        () => decodeMppAuthenticate(value),
        (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
      );
    }
    assert.throws(
      () => validateMppChallenge({ offers: [] }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_challenge',
    );
  });
});

describe('petición de créditos MPP', () => {
  it('construye la petición documentada por gateway sin Authorization', () => {
    const request = buildMppCreditsRequest({
      auth: { kind: 'gateway', provider: 'fly', connectionId: 'c1' },
      orgSlug: 'personal',
      amount: '25',
    });
    assert.equal(request.method, 'POST');
    assert.equal(request.url, `${SPRITES_GATEWAY_BASE}/fly/c1/api/v1/mpp/credits`);
    assert.equal(request.headers['authorization'], undefined);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(request.body ?? ''), { org_slug: 'personal', amount: '25' });
  });

  it('construye la petición directa con token Bearer (solo local)', () => {
    const request = buildMppCreditsRequest({
      auth: { kind: 'direct', baseUrl: 'https://fly.io/', token: 'fly-token' },
      orgSlug: 'abraham-solano-parrales',
      amount: '5',
    });
    assert.equal(request.url, 'https://fly.io/api/v1/mpp/credits');
    assert.equal(request.headers['authorization'], 'Bearer fly-token');
  });

  it('valida los importes permitidos por el openapi', () => {
    assert.deepEqual([...MPP_AMOUNTS], ['5', '10', '25', '50', '100']);
    assert.throws(
      () =>
        buildMppCreditsRequest({
          auth: { kind: 'direct', baseUrl: 'https://fly.io', token: 't' },
          orgSlug: 'personal',
          amount: '7',
        }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_option',
    );
    assert.throws(
      () =>
        buildMppCreditsRequest({
          auth: { kind: 'direct', baseUrl: 'https://fly.io', token: 't' },
          orgSlug: '  ',
          amount: '5',
        }),
      (error: unknown) => error instanceof Http402Error && error.code === 'invalid_option',
    );
  });
});
