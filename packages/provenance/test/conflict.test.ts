import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { claimsConflict, renderResolutionText, resolveConflict, type Resolution } from '../src/conflict.ts';
import { isProvenanceError } from '../src/errors.ts';
import type { Claim, ClaimContext } from '../src/types.ts';
import { makeClaim, makeClaimWith } from './helpers.ts';

function expectResolved(resolution: Resolution) {
  if (resolution.kind !== 'resolved') assert.fail(`se esperaba resolved, se obtuvo ${resolution.kind}`);
  return resolution;
}

function withBrokenContext(): Claim {
  const base = makeClaim();
  return {
    ...base,
    context: { ...base.context, semantics: { meaning: '', task: '' } } as ClaimContext,
  };
}

describe('conflict: claimsConflict', () => {
  it('detecta conflicto con el mismo subject y distinto statement', () => {
    assert.equal(claimsConflict(makeClaimWith({ statement: 'Conservación 30 días.' }), makeClaimWith({ statement: 'Conservación 60 días.' })), true);
  });

  it('no marca conflicto por diferencias de mayúsculas o espacios', () => {
    const base = makeClaim();
    assert.equal(
      claimsConflict(
        makeClaimWith({ subject: '  Política de datos ' }),
        makeClaimWith({ subject: 'política de datos' }),
      ),
      false,
    );
    assert.equal(
      claimsConflict(
        makeClaimWith({ statement: base.statement }),
        makeClaimWith({ statement: `  ${base.statement.toLowerCase()}  ` }),
      ),
      false,
    );
  });

  it('no marca conflicto entre sujetos distintos', () => {
    assert.equal(
      claimsConflict(makeClaimWith({ subject: 'política de datos', statement: 'X' }), makeClaimWith({ subject: 'otro tema', statement: 'Y' })),
      false,
    );
  });
});

describe('conflict: resolveConflict', () => {
  it('rechaza la lista vacía con invalid_conflict, nunca devuelve una lista vacía', () => {
    assert.throws(() => resolveConflict([]), (e: unknown) => isProvenanceError(e, 'invalid_conflict'));
  });

  it('una sola fuente se resuelve y el reason cita su statement', () => {
    const only = makeClaimWith({ id: 'unica', statement: 'Solo hay una fuente.' });
    const resolution = expectResolved(resolveConflict([only]));
    assert.equal(resolution.winner, only);
    assert.deepEqual(resolution.superseded, []);
    assert.match(resolution.reason, /Solo hay una fuente\./);
    assert.match(resolution.reason, /única fuente/);
  });

  it('con dos fuentes gana la más reciente y el reason cita fecha y statement', () => {
    const older = makeClaimWith({
      id: 'antigua',
      statement: 'Los datos se conservan 60 días.',
      asOf: '2026-11-26T09:00:00Z',
      level: 5,
    });
    const newer = makeClaimWith({
      id: 'reciente',
      statement: 'Los datos se conservan 30 días.',
      asOf: '2026-11-27T10:00:00Z',
      level: 5,
    });
    const resolution = expectResolved(resolveConflict([older, newer]));
    assert.equal(resolution.winner, newer);
    assert.deepEqual([...resolution.superseded], [older]);
    assert.match(resolution.reason, /2026-11-27T10:00:00Z/);
    assert.match(resolution.reason, /Los datos se conservan 30 días\./);
  });

  it('si la más reciente tiene menos autoridad, pide decisión humana con ambos niveles', () => {
    const highAuthority = makeClaimWith({
      id: 'oficial',
      statement: 'Los datos se conservan 60 días.',
      asOf: '2026-11-25T09:00:00Z',
      level: 5,
    });
    const lowAuthority = makeClaimWith({
      id: 'blog',
      statement: 'Los datos se conservan 30 días.',
      asOf: '2026-11-27T10:00:00Z',
      level: 1,
    });
    const resolution = resolveConflict([highAuthority, lowAuthority]);
    assert.equal(resolution.kind, 'ask');
    if (resolution.kind !== 'ask') assert.fail('se esperaba ask');
    assert.deepEqual([...resolution.candidates], [highAuthority, lowAuthority]);
    assert.match(resolution.reason, /autoridad 1/);
    assert.match(resolution.reason, /autoridad 5/);
    assert.match(resolution.reason, /2026-11-27T10:00:00Z/);
  });

  it('empate de fecha con distinta autoridad gana la mayor y lo dice', () => {
    const low = makeClaimWith({ id: 'baja', statement: 'Versión baja.', asOf: '2026-11-27T10:00:00Z', level: 1 });
    const high = makeClaimWith({ id: 'alta', statement: 'Versión alta.', asOf: '2026-11-27T10:00:00Z', level: 5 });
    const resolution = expectResolved(resolveConflict([low, high]));
    assert.equal(resolution.winner, high);
    assert.match(resolution.reason, /Desempate por autoridad/);
    assert.match(resolution.reason, /nivel 5 frente a 1/);
  });

  it('rechaza claims con contexto inválido con invalid_context', () => {
    assert.throws(
      () => resolveConflict([withBrokenContext()]),
      (e: unknown) => isProvenanceError(e, 'invalid_context') && /semantics/.test(e.message),
    );
  });
});

describe('conflict: renderResolutionText', () => {
  it('incluye la tarjeta del ganador', () => {
    const winner = makeClaimWith({ id: 'ganadora', asOf: '2026-11-27T10:00:00Z' });
    const loser = makeClaimWith({ id: 'perdedora', asOf: '2026-11-26T09:00:00Z' });
    const text = renderResolutionText(resolveConflict([loser, winner]));
    assert.match(text, /sha1:/);
    assert.match(text, /run_id: run-1/);
    assert.match(text, /ganadora/);
  });

  it('en una decisión pendiente lista los candidatos', () => {
    const high = makeClaimWith({ id: 'oficial', asOf: '2026-11-25T09:00:00Z', level: 5 });
    const low = makeClaimWith({ id: 'blog', asOf: '2026-11-27T10:00:00Z', level: 1 });
    const text = renderResolutionText(resolveConflict([high, low]));
    assert.match(text, /Candidatos: oficial, blog/);
  });
});
