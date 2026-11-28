// Transporte HTTP inyectado: mismo contrato con un servidor falso en memoria,
// sin red y sin credenciales reales. Las respuestas fallidas se convierten en
// HandoffError tipado, nunca en "no hay relevo".

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HandoffError,
  SPRITES_GATEWAY_BASE,
  createRemoteHandoffStore,
  fetchTransport,
  isHandoffError,
  resolveEndpoint,
  serializeHandoff,
} from '../src/index.ts';
import type { HttpRequest, HttpResponse, HttpTransport } from '../src/index.ts';
import { fixtureHandoff } from '../src/testing.ts';
import { runStoreContract } from './contract.ts';

interface FakeState {
  readonly requests: HttpRequest[];
  readonly objects: Map<string, string>;
  nextResponse?: HttpResponse;
  nextError?: Error;
}

function fakeState(): FakeState {
  return { requests: [], objects: new Map() };
}

function idFromUrl(url: string): string {
  return url.slice(url.lastIndexOf('/') + 1).replace(/\.json$/, '');
}

function fakeHttpTransport(state: FakeState): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    state.requests.push(request);
    if (state.nextError !== undefined) {
      const error = state.nextError;
      state.nextError = undefined;
      throw error;
    }
    if (state.nextResponse !== undefined) {
      const response = state.nextResponse;
      state.nextResponse = undefined;
      return response;
    }
    if (request.method === 'PUT') {
      const id = idFromUrl(request.url);
      state.objects.set(id, request.body ?? '');
      return { status: 200, body: '' };
    }
    if (request.url.endsWith('/handoffs')) {
      return { status: 200, body: JSON.stringify([...state.objects.keys()]) };
    }
    const body = state.objects.get(idFromUrl(request.url));
    return body === undefined ? { status: 404, body: '' } : { status: 200, body };
  };
}

function gatewayStore(state: FakeState) {
  return createRemoteHandoffStore({
    auth: { kind: 'gateway', provider: 'proveedor', connectionId: 'conn-1' },
    transport: fakeHttpTransport(state),
  });
}

runStoreContract('remote/gateway', () => {
  const state = fakeState();
  return {
    store: gatewayStore(state),
    cleanup(): void {
      state.requests.length = 0;
      state.objects.clear();
    },
  };
});

describe('resolución del endpoint', () => {
  it('el gateway no envía Authorization', () => {
    const endpoint = resolveEndpoint({ kind: 'gateway', provider: 'p1', connectionId: 'c1' });
    assert.equal(SPRITES_GATEWAY_BASE, 'https://api.sprites.dev/v1/gateway');
    assert.equal(endpoint.baseUrl, 'https://api.sprites.dev/v1/gateway/p1/c1');
    assert.deepEqual(endpoint.headers, { 'content-type': 'application/json' });
    assert.ok(!('authorization' in endpoint.headers));
  });

  it('el modo token normaliza la URL y añade Bearer', () => {
    const endpoint = resolveEndpoint({
      kind: 'token',
      baseUrl: 'https://example.test/base///',
      token: 'token-de-prueba',
    });
    assert.equal(endpoint.baseUrl, 'https://example.test/base');
    assert.equal(endpoint.headers['authorization'], 'Bearer token-de-prueba');
    assert.equal(endpoint.headers['content-type'], 'application/json');
  });
});

describe('store remoto', () => {
  it('PUT envía la serialización canónica a la URL del relevo', async () => {
    const state = fakeState();
    const handoff = fixtureHandoff({ id: 'remote-1' });
    await gatewayStore(state).write(handoff);
    assert.equal(state.requests.length, 1);
    assert.equal(state.requests[0]?.method, 'PUT');
    assert.equal(
      state.requests[0]?.url,
      'https://api.sprites.dev/v1/gateway/proveedor/conn-1/handoffs/remote-1.json',
    );
    assert.equal(state.requests[0]?.body, serializeHandoff(handoff));
  });

  it('404 se distingue de un error de API', async () => {
    const state = fakeState();
    const store = gatewayStore(state);
    await assert.rejects(
      () => store.read('ausente'),
      (error: unknown) => isHandoffError(error, 'not_found'),
    );
    state.nextResponse = { status: 503, body: '' };
    await assert.rejects(
      () => store.read('remote-1'),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'api'));
        assert.equal(error.status, 503);
        return true;
      },
    );
    state.nextResponse = { status: 500, body: '' };
    await assert.rejects(
      () => store.write(fixtureHandoff({ id: 'remote-2' })),
      (error: unknown) => isHandoffError(error, 'api'),
    );
    state.nextResponse = { status: 404, body: '' };
    await assert.rejects(
      () => store.list(),
      (error: unknown) => isHandoffError(error, 'not_found'),
    );
  });

  it('un listado inesperado o corrupto falla con api', async () => {
    const state = fakeState();
    const store = gatewayStore(state);
    state.nextResponse = { status: 200, body: '{' };
    await assert.rejects(
      () => store.list(),
      (error: unknown) => isHandoffError(error, 'api'),
    );
    state.nextResponse = { status: 200, body: '{"ids":["remote-1"]}' };
    await assert.rejects(
      () => store.list(),
      (error: unknown) => isHandoffError(error, 'api'),
    );
    state.nextResponse = { status: 200, body: '["mal id"]' };
    await assert.rejects(
      () => store.list(),
      (error: unknown) => isHandoffError(error, 'api'),
    );
  });

  it('un fallo de transporte es tipado y un HandoffError se propaga intacto', async () => {
    const state = fakeState();
    const store = gatewayStore(state);
    state.nextError = new Error('sin red');
    await assert.rejects(
      () => store.list(),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'transport'));
        assert.equal(((error as HandoffError).cause as Error | undefined)?.message ?? '', 'sin red');
        return true;
      },
    );
    const original = new HandoffError('api', 'fallo del servidor', { status: 429 });
    state.nextError = original;
    await assert.rejects(
      () => store.list(),
      (error: unknown) => error === original,
    );
  });

  it('rechaza ids inválidos y pathPrefix inválido', async () => {
    const state = fakeState();
    const store = gatewayStore(state);
    await assert.rejects(
      () => store.read('../secreto'),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    for (const prefix of ['mal/prefix', '..', '.']) {
      assert.throws(
        () =>
          createRemoteHandoffStore({
            auth: { kind: 'gateway', provider: 'p1', connectionId: 'c1' },
            transport: fakeHttpTransport(state),
            pathPrefix: prefix,
          }),
        (error: unknown) => isHandoffError(error, 'invalid_option'),
      );
    }
  });

  it('un relevo corrupto del servidor se rechaza al leer', async () => {
    const state = fakeState();
    state.objects.set('roto', '{');
    await assert.rejects(
      () => gatewayStore(state).read('roto'),
      (error: unknown) => isHandoffError(error, 'parse'),
    );
  });
});

describe('fetchTransport', () => {
  it('devuelve status y cuerpo de la Response inyectada', async () => {
    const okFetch: typeof fetch = async () => new Response('{"ok":true}', { status: 201 });
    const response = await fetchTransport(okFetch)({
      method: 'GET',
      url: 'https://example.test/relevos',
      headers: { accept: 'application/json' },
    });
    assert.deepEqual(response, { status: 201, body: '{"ok":true}' });
  });

  it('convierte un fallo de red en transport con cause', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('red caída');
    };
    await assert.rejects(
      () =>
        fetchTransport(failingFetch)({
          method: 'PUT',
          url: 'https://example.test/relevos',
          headers: {},
          body: '{}',
        }),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'transport'));
        assert.equal(((error as HandoffError).cause as Error | undefined)?.message ?? '', 'red caída');
        return true;
      },
    );
  });
});
