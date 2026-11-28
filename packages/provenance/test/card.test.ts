import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertValidProvenanceCard,
  assertValidSha1,
  isProvenanceCard,
  parseCardJson,
  renderCardJson,
  renderCardText,
} from '../src/card.ts';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';
import type { ProvenanceCard } from '../src/types.ts';

const CARD = makeCard();

describe('card: renderCardText', () => {
  it('muestra todos los campos de la tarjeta', () => {
    const text = renderCardText(CARD);
    for (const fragment of [
      `id: ${CARD.source.id}`,
      `sha1: ${CARD.source.sha1}`,
      `ubicación: ${CARD.source.location}`,
      `run_id: ${CARD.toolRun.runId}`,
      `herramienta: ${CARD.toolRun.tool}`,
      `modelo: ${CARD.toolRun.model}`,
      `proveedor: ${CARD.toolRun.provider}`,
      `nombre: ${CARD.sprite.sprite}`,
      `permiso: ${CARD.sprite.permission}`,
      `Fecha observada: ${CARD.observedAt}`,
    ]) {
      assert.ok(text.includes(fragment), `falta "${fragment}" en:\n${text}`);
    }
  });

  it('rechaza una tarjeta inválida en lugar de renderizarla', () => {
    const bad = makeCard({ source: { ...CARD.source, sha1: 'corto' } });
    assert.throws(() => renderCardText(bad), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });
});

describe('card: renderCardJson y parseCardJson', () => {
  it('es determinista y hace round trip', () => {
    const first = renderCardJson(CARD);
    const second = renderCardJson(CARD);
    assert.equal(first, second);

    const reordered: ProvenanceCard = {
      observedAt: CARD.observedAt,
      sprite: CARD.sprite,
      toolRun: CARD.toolRun,
      source: CARD.source,
    };
    assert.equal(renderCardJson(reordered), first);

    const parsed = parseCardJson(first);
    assert.deepEqual(parsed, CARD);
    assert.equal(renderCardJson(parsed), first);
  });

  it('JSON roto lanza invalid_card', () => {
    assert.throws(() => parseCardJson('{"source":'), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });

  it('JSON válido pero con sha1 corto lanza invalid_card', () => {
    const bad = { ...CARD, source: { ...CARD.source, sha1: 'abc' } };
    assert.throws(() => parseCardJson(JSON.stringify(bad)), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });
});

describe('card: validación', () => {
  it('assertValidSha1 exige 40 hexadecimales en minúscula', () => {
    assert.doesNotThrow(() => assertValidSha1('a'.repeat(40)));
    assert.throws(() => assertValidSha1('a'.repeat(39)), (e: unknown) => isProvenanceError(e, 'invalid_card'));
    assert.throws(() => assertValidSha1('A'.repeat(40)), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });

  it('assertValidProvenanceCard rechaza sha1 corto y observedAt inválido', () => {
    const shortSha = makeCard({ source: { ...CARD.source, sha1: 'abc123' } });
    assert.throws(
      () => assertValidProvenanceCard(shortSha),
      (e: unknown) => isProvenanceError(e, 'invalid_card') && /source\.sha1/.test(e.message),
    );

    const badDate = makeCard({ observedAt: 'no-es-una-fecha' });
    assert.throws(
      () => assertValidProvenanceCard(badDate),
      (e: unknown) => isProvenanceError(e, 'invalid_card') && /observedAt/.test(e.message),
    );
    assert.doesNotThrow(() => assertValidProvenanceCard(CARD));
  });

  it('isProvenanceCard nunca lanza y distingue válidas de inválidas', () => {
    assert.equal(isProvenanceCard(CARD), true);
    for (const value of [null, undefined, 42, 'tarjeta', [], {}, { source: {} }]) {
      assert.doesNotThrow(() => isProvenanceCard(value));
      assert.equal(isProvenanceCard(value), false);
    }
    assert.equal(isProvenanceCard(makeCard({ observedAt: 'mal' })), false);
  });
});
