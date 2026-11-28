// Transporte HTTP: se comprueba contra node:http real, incluido el timeout,
// y se verifica que los errores de red no revelen URL con credenciales.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SpriteRebuildError, isSpriteRebuildError } from '../src/errors.ts';
import {
  fetchTransport,
  GATEWAY_LIST_URL,
  joinUrlPath,
  readJson,
  SPRITES_API_BASE,
  SPRITES_GATEWAY_BASE,
} from '../src/transport.ts';
import type { HttpTransport } from '../src/types.ts';
import { jsonReply, redirectFetch, startFakeHttp } from './fakes.ts';

describe('transporte HTTP', () => {
  it('usa fetch de verdad contra un servidor node:http', async () => {
    const server = await startFakeHttp(() => jsonReply({ ok: true }));
    try {
      const transport = fetchTransport(redirectFetch(server.baseUrl));
      const response = await transport({
        method: 'POST', url: 'https://api.sprites.dev/v1/gateway/box/conn/files',
        headers: { 'content-type': 'application/json' }, body: '{"a":1}',
      });
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), { ok: true });
      assert.equal(server.requests[0]?.method, 'POST');
      assert.equal(server.requests[0]?.path, '/v1/gateway/box/conn/files');
      assert.equal(server.requests[0]?.body, '{"a":1}');
    } finally {
      await server.close();
    }
  });

  it('tipsa fallos de red sin filtrar secretos de la URL', async () => {
    const transport = fetchTransport(async () => {
      throw new Error('conectado con token-falso-de-prueba');
    });
    await assert.rejects(transport({
      method: 'GET', url: 'https://api.sprites.dev/v1/gateway/list?token=token-falso-de-prueba', headers: {},
    }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'transport_failed'));
      assert.equal(error.message.includes('token-falso-de-prueba'), false);
      assert.equal(error.message.includes('api.sprites.dev'), true);
      return true;
    });
  });

  it('respeta timeoutMs y valida su valor', async () => {
    const server = await startFakeHttp(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
      return jsonReply({ ok: true });
    });
    try {
      const transport = fetchTransport(redirectFetch(server.baseUrl));
      await assert.rejects(transport({
        method: 'GET', url: 'https://api.sprites.dev/lento', headers: {}, timeoutMs: 20,
      }), (error: unknown) => isSpriteRebuildError(error, 'transport_failed'));
      await assert.rejects(transport({
        method: 'GET', url: 'https://api.sprites.dev/lento', headers: {}, timeoutMs: 0,
      }), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
      await assert.rejects(transport({
        method: 'GET', url: 'https://api.sprites.dev/lento', headers: {}, timeoutMs: Number.NaN,
      }), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    } finally {
      await server.close();
    }
  });
});

describe('readJson', () => {
  const request = { method: 'GET' as const, url: 'https://api.sprites.dev/v1/sprites', headers: {} };

  it('parsea y valida una respuesta correcta', async () => {
    const transport: HttpTransport = async () => ({ status: 200, body: '{"nombre":"demo"}' });
    assert.deepEqual(await readJson(transport, request, (value) => {
      const record = value as { nombre: string };
      return record.nombre;
    }), 'demo');
  });

  it('tipa estados, JSON inválido y errores del validador', async () => {
    const badStatus: HttpTransport = async () => ({ status: 403, body: '{"error":"forbidden"}' });
    await assert.rejects(readJson(badStatus, request, (value) => value), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.status, 403);
      return true;
    });

    const badJson: HttpTransport = async () => ({ status: 200, body: 'no-es-json' });
    await assert.rejects(readJson(badJson, request, (value) => value), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.message.includes('JSON inválido'), true);
      return true;
    });

    const typedValidator: HttpTransport = async () => ({ status: 200, body: '{}' });
    await assert.rejects(readJson(typedValidator, request, () => {
      throw new SpriteRebuildError('api_error', 'campo requerido ausente');
    }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.message, 'campo requerido ausente');
      return true;
    });

    const plainValidator: HttpTransport = async () => ({ status: 200, body: '{}' });
    await assert.rejects(readJson(plainValidator, request, () => {
      throw new Error('validator roto');
    }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.message.includes('validación fallida'), true);
      return true;
    });
  });
});

describe('composición de URLs', () => {
  it('une base y ruta sin duplicar barras', () => {
    assert.equal(joinUrlPath('https://demo.sprites.app/', '/health'), 'https://demo.sprites.app/health');
    assert.equal(joinUrlPath('https://demo.sprites.app', 'health'), 'https://demo.sprites.app/health');
    assert.equal(joinUrlPath('https://demo.sprites.app///', '///health'), 'https://demo.sprites.app/health');
  });

  it('expone las URL fijas del gateway sin credenciales incrustadas', () => {
    assert.equal(SPRITES_API_BASE, 'https://api.sprites.dev');
    assert.equal(SPRITES_GATEWAY_BASE, 'https://api.sprites.dev/v1/gateway');
    assert.equal(GATEWAY_LIST_URL, 'https://api.sprites.dev/v1/gateway/list');
  });
});
