import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertClaimContext, assertValidClaim, hasAllContextParts, missingContextParts } from '../src/context.ts';
import { isProvenanceError } from '../src/errors.ts';
import { CONTEXT_PARTS, type Claim, type ClaimContext, type ContextPart } from '../src/types.ts';
import { makeCard } from '../src/testing.ts';
import { makeClaim } from './helpers.ts';

function withoutPart(part: ContextPart): Claim {
  const claim = makeClaim();
  const context: Record<string, unknown> = { ...claim.context };
  delete context[part];
  return { ...claim, context: context as unknown as ClaimContext };
}

function dirtyPart(part: ContextPart): Claim {
  const claim = makeClaim();
  const context: Record<string, unknown> = { ...claim.context };
  if (part === 'semantics') context[part] = { meaning: '', task: '' };
  else if (part === 'authority') context[part] = { level: -1, basis: 'sin base' };
  else if (part === 'policy') context[part] = { effect: 'desconocido', rule: 'x' };
  else if (part === 'freshness') context[part] = { asOf: 'no-es-fecha', supersedes: [] };
  else context[part] = makeCard({ source: { ...claim.context.provenance.source, sha1: 'corto' } });
  return { ...claim, context: context as unknown as ClaimContext };
}

describe('context: missingContextParts', () => {
  it('una claim completa no tiene partes faltantes', () => {
    assert.deepEqual(missingContextParts(makeClaim()), []);
    assert.equal(hasAllContextParts(makeClaim()), true);
  });

  it('quitar o ensuciar una parte devuelve exactamente esa parte, en orden CONTEXT_PARTS', () => {
    for (const part of CONTEXT_PARTS) {
      assert.deepEqual(missingContextParts(withoutPart(part)), [part], `parte ${part} quitada`);
      assert.deepEqual(missingContextParts(dirtyPart(part)), [part], `parte ${part} ensuciada`);
    }
  });

  it('varias partes faltantes se devuelven en el orden de CONTEXT_PARTS', () => {
    const claim = makeClaim();
    const context: Record<string, unknown> = { ...claim.context };
    delete context['freshness'];
    delete context['semantics'];
    delete context['provenance'];
    const broken = { ...claim, context: context as unknown as ClaimContext };
    assert.deepEqual(missingContextParts(broken), ['semantics', 'freshness', 'provenance']);
    assert.equal(hasAllContextParts(broken), false);
  });

  it('authority.level negativo o no entero cuenta como incompleto', () => {
    const base = makeClaim();
    const negative = makeClaim({
      context: { ...base.context, authority: { level: -1, basis: 'oficial' } },
    });
    const fractional = makeClaim({
      context: { ...base.context, authority: { level: 1.5, basis: 'oficial' } },
    });
    assert.deepEqual(missingContextParts(negative), ['authority']);
    assert.deepEqual(missingContextParts(fractional), ['authority']);
  });

  it('supersedes con fecha inválida cuenta como incompleto', () => {
    const base = makeClaim();
    const bad = makeClaim({
      context: {
        ...base.context,
        freshness: { asOf: '2026-11-27T10:00:00Z', supersedes: ['no-es-fecha'] },
      },
    });
    assert.deepEqual(missingContextParts(bad), ['freshness']);
  });
});

describe('context: aserciones', () => {
  it('assertClaimContext no lanza con una claim completa', () => {
    assert.doesNotThrow(() => assertClaimContext(makeClaim()));
  });

  it('assertClaimContext lanza invalid_context con los nombres de las partes', () => {
    const claim = dirtyPart('semantics');
    const context: Record<string, unknown> = { ...claim.context };
    delete context['provenance'];
    const broken = { ...claim, context: context as unknown as ClaimContext };
    assert.throws(
      () => assertClaimContext(broken),
      (e: unknown) =>
        isProvenanceError(e, 'invalid_context') &&
        /semantics/.test(e.message) &&
        /provenance/.test(e.message) &&
        /claim-1/.test(e.message),
    );
  });

  it('assertValidClaim lanza invalid_claim si subject o statement están vacíos', () => {
    assert.doesNotThrow(() => assertValidClaim(makeClaim()));
    assert.throws(
      () => assertValidClaim(makeClaim({ subject: '   ' })),
      (e: unknown) => isProvenanceError(e, 'invalid_claim') && /subject/.test(e.message),
    );
    assert.throws(
      () => assertValidClaim(makeClaim({ statement: '' })),
      (e: unknown) => isProvenanceError(e, 'invalid_claim') && /statement/.test(e.message),
    );
  });

  it('assertValidClaim lanza invalid_context cuando el contexto está incompleto', () => {
    assert.throws(
      () => assertValidClaim(dirtyPart('policy')),
      (e: unknown) => isProvenanceError(e, 'invalid_context') && /policy/.test(e.message),
    );
  });
});
