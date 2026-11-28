import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';
import { fetchTransport, resolveEndpoint } from '../src/transport.ts';
import { renderVerificationText, verifyCardRemote, verifyCardsRemote } from '../src/verify.ts';
import { FIXTURE_BODY, startFakeSource } from './fakes/source-server.ts';

const DIGEST = createHash('sha1').update(FIXTURE_BODY, 'utf8').digest('hex');
const MATCHING = makeCard({
  source: { id: 'doc-bueno', sha1: DIGEST, location: 'docs/politica.md' },
});
const MISMATCH = makeCard({
  source: { id: 'doc-malo', sha1: 'b'.repeat(40), location: 'docs/politica.md' },
});

describe('verify: tarjetas contra la fuente remota', () => {
  it('confirma una tarjeta cuyo digest coincide, sin enviar Authorization en gateway', async () => {
    const fake = await startFakeSource({ basePath: '/v1/gateway/box/conn-123', rejectAuthorization: true });
    try {
      const gateway = resolveEndpoint('box', { kind: 'gateway', connectionId: 'conn-123' });
      const result = await verifyCardRemote({
        transport: fetchTransport(),
        endpoint: { baseUrl: fake.base, headers: gateway.headers },
        card: MATCHING,
      });
      assert.deepEqual(result, {
        cardId: 'doc-bueno',
        sourceId: 'doc-bueno',
        ok: true,
        digest: DIGEST,
        problem: null,
      });
      assert.equal(fake.requests[0]?.authorization, undefined);
      assert.equal(fake.requests[0]?.path, '/v1/gateway/box/conn-123/docs/politica.md');
    } finally {
      await fake.close();
    }
  });

  it('reporta la discrepancia de digest con motivo, no como éxito ni como ausencia', async () => {
    const fake = await startFakeSource();
    try {
      const result = await verifyCardRemote({
        transport: fetchTransport(),
        endpoint: { baseUrl: fake.base, headers: {} },
        card: MISMATCH,
      });
      assert.equal(result.ok, false);
      assert.equal(result.digest, DIGEST);
      assert.match(result.problem ?? '', /no coincide/);
      assert.match(renderVerificationText([result]), /Incorrectas: 1/);
    } finally {
      await fake.close();
    }
  });

  it('un fallo HTTP se propaga: nunca se convierte en verificación negativa', async () => {
    const fake = await startFakeSource({ status: 500 });
    try {
      await assert.rejects(
        verifyCardRemote({
          transport: fetchTransport(),
          endpoint: { baseUrl: fake.base, headers: {} },
          card: MATCHING,
        }),
        (e: unknown) => isProvenanceError(e, 'remote') && e.status === 500,
      );
    } finally {
      await fake.close();
    }
  });

  it('la verificación en lote conserva el orden y rechaza tarjetas inválidas', async () => {
    const fake = await startFakeSource();
    try {
      const endpoint = { baseUrl: fake.base, headers: {} };
      const transport = fetchTransport();
      const results = await verifyCardsRemote({ transport, endpoint, cards: [MATCHING, MISMATCH, MATCHING] });
      assert.deepEqual(
        results.map((result) => result.ok),
        [true, false, true],
      );
      const text = renderVerificationText(results);
      assert.match(text, /Verificadas: 3/);
      assert.match(text, /Correctas: 2/);
      assert.match(text, /Incorrectas: 1/);
      assert.equal(fake.requests.length, 3);

      const broken = makeCard({ source: { ...MATCHING.source, sha1: 'corto' } });
      await assert.rejects(
        verifyCardsRemote({ transport, endpoint, cards: [broken] }),
        (e: unknown) => isProvenanceError(e, 'invalid_card'),
      );
    } finally {
      await fake.close();
    }
  });
});
