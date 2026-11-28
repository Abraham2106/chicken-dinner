import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  assertCardMatchesDigest,
  encodeSourcePath,
  fetchSourceDigest,
  sha1Hex,
} from '../src/digest.ts';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';
import {
  SPRITES_GATEWAY_BASE,
  fetchTransport,
  requireOk,
  resolveEndpoint,
} from '../src/transport.ts';
import { FIXTURE_BODY, startFakeSource } from './fakes/source-server.ts';

const TOKEN = 'tok-de-prueba-no-real';
const EXPECTED_DIGEST = createHash('sha1').update(FIXTURE_BODY, 'utf8').digest('hex');

describe('transport: resolveEndpoint', () => {
  it('en modo gateway apunta al gateway de Sprites y no pone Authorization', () => {
    const endpoint = resolveEndpoint('box', { kind: 'gateway', connectionId: 'conn-123' });
    assert.equal(endpoint.baseUrl, 'https://api.sprites.dev/v1/gateway/box/conn-123');
    assert.equal(endpoint.baseUrl, `${SPRITES_GATEWAY_BASE}/box/conn-123`);
    assert.equal(endpoint.headers['authorization'], undefined);
    assert.equal(endpoint.headers['content-type'], 'application/json');
  });

  it('en modo token pone Bearer y el token nunca aparece en la URL', () => {
    const endpoint = resolveEndpoint('box', {
      kind: 'token',
      baseUrl: 'http://127.0.0.1:9999/base/',
      token: TOKEN,
    });
    assert.equal(endpoint.baseUrl, 'http://127.0.0.1:9999/base');
    assert.equal(endpoint.headers['authorization'], `Bearer ${TOKEN}`);
    assert.ok(!endpoint.baseUrl.includes(TOKEN));
  });

  it('rechaza opciones inválidas con invalid_option', () => {
    assert.throws(
      () => resolveEndpoint('box/', { kind: 'gateway', connectionId: 'conn-123' }),
      (e: unknown) => isProvenanceError(e, 'invalid_option'),
    );
    assert.throws(
      () => resolveEndpoint('box', { kind: 'gateway', connectionId: 'conn/123' }),
      (e: unknown) => isProvenanceError(e, 'invalid_option'),
    );
    assert.throws(
      () => resolveEndpoint('box', { kind: 'token', baseUrl: 'http://127.0.0.1:1', token: '' }),
      (e: unknown) => isProvenanceError(e, 'invalid_option'),
    );
  });
});

describe('transport: gateway local sin Authorization', () => {
  it('fetchSourceDigest contra el servidor falso del gateway no envía Authorization', async () => {
    const fake = await startFakeSource({
      basePath: '/v1/gateway/box/conn-123',
      rejectAuthorization: true,
    });
    try {
      const gateway = resolveEndpoint('box', { kind: 'gateway', connectionId: 'conn-123' });
      assert.equal(gateway.headers['authorization'], undefined);
      const endpoint = { baseUrl: fake.base, headers: gateway.headers };
      const digest = await fetchSourceDigest({ transport: fetchTransport(), endpoint, path: 'docs/politica.md' });
      assert.equal(digest, EXPECTED_DIGEST);
      assert.equal(fake.requests.length, 1);
      assert.equal(fake.requests[0]?.path, '/v1/gateway/box/conn-123/docs/politica.md');
      assert.equal(fake.requests[0]?.authorization, undefined);
    } finally {
      await fake.close();
    }
  });

  it('en modo token el servidor falso recibe el Bearer y la URL sigue limpia', async () => {
    const fake = await startFakeSource({ bearerToken: TOKEN });
    try {
      const endpoint = resolveEndpoint('box', {
        kind: 'token',
        baseUrl: `${fake.base}/`,
        token: TOKEN,
      });
      const digest = await fetchSourceDigest({ transport: fetchTransport(), endpoint, path: 'docs/politica.md' });
      assert.equal(digest, EXPECTED_DIGEST);
      assert.equal(fake.requests.length, 1);
      assert.equal(fake.requests[0]?.authorization, `Bearer ${TOKEN}`);
      assert.ok(!fake.requests[0]?.path.includes(TOKEN));
    } finally {
      await fake.close();
    }
  });
});

describe('transport: errores', () => {
  it('requireOk lanza ProvenanceError(remote) con status 500', () => {
    assert.throws(
      () => requireOk({ status: 500, body: '' }, 'digest de docs/politica.md'),
      (e: unknown) => isProvenanceError(e, 'remote') && e.status === 500 && /500/.test(e.message),
    );
    assert.throws(
      () => requireOk({ status: 500, body: 'secreto-no-debe-filtrarse' }),
      (e: unknown) => isProvenanceError(e, 'remote') && !/secreto-no-debe-filtrarse/.test(e.message),
    );
    assert.equal(requireOk({ status: 200, body: 'ok' }).body, 'ok');
  });

  it('fetchTransport convierte un fetch que rechaza en ProvenanceError(transport)', async () => {
    const failingFetch = (async () => {
      throw new Error('sin red');
    }) as unknown as typeof fetch;
    const transport = fetchTransport(failingFetch);
    await assert.rejects(
      transport({ method: 'GET', url: 'https://example.invalid/docs', headers: {} }),
      (e: unknown) => isProvenanceError(e, 'transport'),
    );
  });

  it('fetchSourceDigest sobre 500 lanza remote y no devuelve un hash vacío', async () => {
    const fake = await startFakeSource({ status: 500 });
    try {
      let digest: string | undefined;
      await assert.rejects(
        (async () => {
          digest = await fetchSourceDigest({
            transport: fetchTransport(),
            endpoint: { baseUrl: fake.base, headers: {} },
            path: 'docs/politica.md',
          });
        })(),
        (e: unknown) => isProvenanceError(e, 'remote'),
      );
      assert.equal(digest, undefined);
    } finally {
      await fake.close();
    }
  });
});

describe('digest: hashing y rutas', () => {
  it('sha1Hex coincide con createHash de node:crypto', () => {
    const bytes = new TextEncoder().encode('abc');
    assert.equal(sha1Hex(bytes), createHash('sha1').update(bytes).digest('hex'));
    assert.equal(sha1Hex(bytes), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  });

  it('encodeSourcePath codifica espacios y rechaza la ruta vacía', () => {
    assert.equal(encodeSourcePath('docs/mi politica.md'), 'docs/mi%20politica.md');
    assert.equal(encodeSourcePath('/docs/politica.md/'), 'docs/politica.md');
    assert.throws(() => encodeSourcePath(''), (e: unknown) => isProvenanceError(e, 'invalid_option'));
    assert.throws(() => encodeSourcePath('///'), (e: unknown) => isProvenanceError(e, 'invalid_option'));
  });

  it('assertCardMatchesDigest acepta el digest correcto y rechaza uno distinto', () => {
    const card = makeCard();
    assert.doesNotThrow(() => assertCardMatchesDigest(card, card.source.sha1));
    assert.throws(
      () => assertCardMatchesDigest(card, 'b'.repeat(40)),
      (e: unknown) => isProvenanceError(e, 'invalid_card') && /no coincide/.test(e.message),
    );
    assert.throws(
      () => assertCardMatchesDigest(card, 'corto'),
      (e: unknown) => isProvenanceError(e, 'invalid_card'),
    );
  });
});
