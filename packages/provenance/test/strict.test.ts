import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertStrictCardShape,
  hasStrictCardShape,
  parseCardJson,
  parseCardJsonStrict,
  renderCardJson,
} from '../src/card.ts';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';

const CARD = makeCard();

describe('card: validación estricta', () => {
  it('acepta una tarjeta canónica y la conserva en el round trip', () => {
    const parsed = parseCardJsonStrict(renderCardJson(CARD));
    assert.deepEqual(parsed, CARD);
    assert.equal(hasStrictCardShape(CARD), true);
    assert.doesNotThrow(() => assertStrictCardShape(CARD));
  });

  it('rechaza claves desconocidas en la raíz', () => {
    const extra = { ...CARD, adicional: 'no permitido' };
    assert.equal(hasStrictCardShape(extra), false);
    assert.throws(() => parseCardJsonStrict(JSON.stringify(extra)), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });

  it('rechaza claves desconocidas o ausentes en objetos anidados', () => {
    const extraNested = {
      ...CARD,
      source: { ...CARD.source, extra: 1 },
    };
    assert.throws(
      () => parseCardJsonStrict(JSON.stringify(extraNested)),
      (e: unknown) => isProvenanceError(e, 'invalid_card'),
    );
    const missingNested = {
      ...CARD,
      toolRun: { runId: CARD.toolRun.runId, tool: CARD.toolRun.tool, model: CARD.toolRun.model },
    };
    assert.throws(
      () => parseCardJsonStrict(JSON.stringify(missingNested)),
      (e: unknown) => isProvenanceError(e, 'invalid_card'),
    );
  });

  it('parseCardJson sigue aceptando el campo extra que parseCardJsonStrict rechaza', () => {
    const loose = JSON.stringify({ ...CARD, nota: 'informativo' });
    assert.doesNotThrow(() => parseCardJson(loose));
    assert.throws(() => parseCardJsonStrict(loose), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });
});
