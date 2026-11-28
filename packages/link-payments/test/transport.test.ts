// Transporte HTTP inyectable: construcción de la URL del gateway, mapeo de
// estados y parseo estricto del cuerpo.
// Documentación oficial: https://docs.fly.io/sprites/concepts/connectors.md
// https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isLinkPaymentsError, type LinkErrorCode } from '../src/errors.ts';
import {
  SPRITES_GATEWAY_BASE,
  assertNoAuthorization,
  assertStatus,
  gatewayBaseUrl,
  jsonRequestHeaders,
  parseJsonBody,
  spendRequestsUrl,
  type HttpResponse,
} from '../src/transport.ts';

function response(status: number, body = ''): HttpResponse {
  return { status, headers: {}, body: new TextEncoder().encode(body) };
}

function expectCode(run: () => unknown, code: LinkErrorCode): void {
  assert.throws(run, (error: unknown) => isLinkPaymentsError(error, code));
}

describe('transporte', () => {
  it('construye la URL del gateway sin exponer credenciales', () => {
    assert.equal(SPRITES_GATEWAY_BASE, 'https://api.sprites.dev/v1/gateway');
    assert.equal(gatewayBaseUrl('conn_lab'), 'https://api.sprites.dev/v1/gateway/link/conn_lab');
    expectCode(() => gatewayBaseUrl('../fuga'), 'invalid_request');
    assert.equal(spendRequestsUrl('https://x.test/base///'), 'https://x.test/base/spend_requests');
    assert.deepEqual(jsonRequestHeaders(false), { accept: 'application/json' });
    assert.deepEqual(jsonRequestHeaders(true), { accept: 'application/json', 'content-type': 'application/json' });
  });

  it('rechaza Authorization en modo gateway con cualquier capitalización', () => {
    assertNoAuthorization({ accept: 'application/json' });
    expectCode(() => assertNoAuthorization({ Authorization: 'Bearer x' }), 'auth');
    expectCode(() => assertNoAuthorization({ authorization: 'Bearer x' }), 'auth');
  });

  it('mapea estados HTTP a códigos estables', () => {
    const cases: ReadonlyArray<readonly [number, LinkErrorCode]> = [
      [200, 'api'],
      [401, 'auth'],
      [403, 'auth'],
      [404, 'not_found'],
      [409, 'conflict'],
      [429, 'rate_limited'],
      [422, 'invalid_request'],
      [503, 'api'],
    ];
    for (const [status, code] of cases) {
      if (status >= 200 && status < 300) {
        assert.equal(assertStatus(response(status), 'prueba').status, status);
      } else {
        expectCode(() => assertStatus(response(status, '{"message":"detalle del servidor"}'), 'prueba'), code);
      }
    }
  });

  it('parsea el cuerpo con cuidado: vacío es undefined, inválido es error', () => {
    assert.equal(parseJsonBody(response(200, ''), 'prueba'), undefined);
    assert.deepEqual(parseJsonBody(response(200, '{"ok":true}'), 'prueba'), { ok: true });
    expectCode(() => parseJsonBody(response(200, '{roto'), 'prueba'), 'parse');
  });
});
