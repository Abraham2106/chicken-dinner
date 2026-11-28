import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeCard,
  filterByPermission,
  filterFreshClaims,
  isFreshAt,
  permissionMatches,
  renderCardSummaryText,
  renderClaimSummaryText,
  summarizeCards,
  summarizeClaims,
} from '../src/query.ts';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';
import type { Claim, PolicyEffect, ProvenanceCard } from '../src/types.ts';
import { makeClaimWith } from './helpers.ts';

function withEffect(claim: Claim, effect: PolicyEffect): Claim {
  return {
    ...claim,
    context: { ...claim.context, policy: { ...claim.context.policy, effect } },
  };
}

const READ_CARD = makeCard({ sprite: { sprite: 'sprite-1', permission: 'box:read' } });
const WRITE_CARD = makeCard({
  source: { id: 'src-2', sha1: 'b'.repeat(40), location: 'docs/dos.md' },
  sprite: { sprite: 'sprite-1', permission: 'box:write' },
});

describe('query: permisos', () => {
  it('coincidencia exacta, comodín de sufijo y denegación por defecto', () => {
    assert.equal(permissionMatches('box:read', 'box:read'), true);
    assert.equal(permissionMatches('box:*', 'box:read'), true);
    assert.equal(permissionMatches('*', 'box:write'), true);
    assert.equal(permissionMatches('box:read', 'box:write'), false);
    assert.equal(permissionMatches('box:*', 'github:read'), false);
    assert.equal(permissionMatches('boxreader', 'box:read'), false);
  });

  it('rechaza entradas vacías con invalid_option', () => {
    assert.throws(() => permissionMatches('', 'box:read'), (e: unknown) => isProvenanceError(e, 'invalid_option'));
    assert.throws(() => permissionMatches('box:read', '   '), (e: unknown) => isProvenanceError(e, 'invalid_option'));
  });

  it('authorizeCard lanza permission_denied cuando falta el permiso', () => {
    assert.doesNotThrow(() => authorizeCard(READ_CARD, 'box:read'));
    assert.throws(
      () => authorizeCard(READ_CARD, 'box:write'),
      (e: unknown) => isProvenanceError(e, 'permission_denied') && /box:write/.test(e.message),
    );
  });

  it('filterByPermission devuelve solo las tarjetas autorizadas y valida la entrada', () => {
    assert.deepEqual(filterByPermission([READ_CARD, WRITE_CARD], 'box:read'), [READ_CARD]);
    assert.deepEqual(filterByPermission([READ_CARD, WRITE_CARD], 'box:*'), [READ_CARD, WRITE_CARD]);
    assert.deepEqual(filterByPermission([], 'box:read'), []);
    const invalid = makeCard({ source: { ...READ_CARD.source, sha1: 'corto' } });
    assert.throws(
      () => filterByPermission([invalid, READ_CARD], 'box:read'),
      (e: unknown) => isProvenanceError(e, 'invalid_card'),
    );
  });
});

describe('query: frescura', () => {
  const at = '2026-11-27T12:00:00Z';
  const claim = makeClaimWith({ asOf: '2026-11-27T10:00:00Z' });

  it('isFreshAt compara contra el instante dado, no contra el reloj', () => {
    assert.equal(isFreshAt(claim, { at }), true);
    assert.equal(isFreshAt(claim, { at: '2026-11-27T09:00:00Z' }), false);
    assert.equal(isFreshAt(claim, { at: Date.parse(at) }), true);
    assert.equal(isFreshAt(claim, { at, maxAgeMs: 2 * 60 * 60 * 1000 }), true);
    assert.equal(isFreshAt(claim, { at, maxAgeMs: 60 * 60 * 1000 }), false);
  });

  it('rechaza instantes y edades inválidas', () => {
    assert.throws(() => isFreshAt(claim, { at: 'no-fecha' }), (e: unknown) => isProvenanceError(e, 'invalid_option'));
    assert.throws(() => isFreshAt(claim, { at: Number.NaN }), (e: unknown) => isProvenanceError(e, 'invalid_option'));
    assert.throws(() => isFreshAt(claim, { at, maxAgeMs: -1 }), (e: unknown) => isProvenanceError(e, 'invalid_option'));
    assert.throws(() => isFreshAt(claim, { at, maxAgeMs: 1.5 }), (e: unknown) => isProvenanceError(e, 'invalid_option'));
  });

  it('filterFreshClaims ordena de más reciente a más antiguo por asOf y luego por id', () => {
    const vieja = makeClaimWith({ id: 'a-vieja', asOf: '2026-11-25T10:00:00Z' });
    const nueva = makeClaimWith({ id: 'b-nueva', asOf: '2026-11-27T10:00:00Z' });
    const futura = makeClaimWith({ id: 'c-futura', asOf: '2026-11-28T10:00:00Z' });
    const filtered = filterFreshClaims([vieja, futura, nueva], { at });
    assert.deepEqual(
      filtered.map((item) => item.id),
      ['b-nueva', 'a-vieja'],
    );
    assert.doesNotThrow(() => assert.deepEqual(filterFreshClaims([], { at }), []));
  });
});

describe('query: reportes agregados', () => {
  it('summarizeClaims cuenta efectos, temas, autoridad y rango de fechas', () => {
    const allow = makeClaimWith({ subject: 'política de datos', asOf: '2026-01-01T00:00:00Z', level: 1 });
    const deny = withEffect(
      makeClaimWith({ id: 'c-2', subject: 'acceso', asOf: '2026-06-01T00:00:00Z', level: 9 }),
      'deny',
    );
    const approval = withEffect(
      makeClaimWith({ id: 'c-3', subject: 'política de datos', asOf: '2026-03-01T00:00:00Z', level: 5 }),
      'require_approval',
    );
    const summary = summarizeClaims([allow, deny, approval]);
    assert.equal(summary.count, 3);
    assert.deepEqual({ ...summary.effects }, { allow: 1, deny: 1, require_approval: 1 });
    assert.deepEqual([...summary.subjects], ['acceso', 'política de datos']);
    assert.equal(summary.minAuthority, 1);
    assert.equal(summary.maxAuthority, 9);
    assert.equal(summary.oldestAsOf, '2026-01-01T00:00:00Z');
    assert.equal(summary.newestAsOf, '2026-06-01T00:00:00Z');
    const text = renderClaimSummaryText(summary);
    assert.match(text, /Claims: 3/);
    assert.match(text, /require_approval=1/);
  });

  it('summarizeClaims de una lista vacía no inventa fechas ni autoridad', () => {
    const summary = summarizeClaims([]);
    assert.equal(summary.minAuthority, null);
    assert.equal(summary.oldestAsOf, null);
    assert.match(renderClaimSummaryText(summary), /n\/d/);
  });

  it('summarizeCards agrupa fuentes, herramientas, modelos, sprites y permisos', () => {
    const older = makeCard({ observedAt: '2026-01-01T00:00:00Z' });
    const newer = makeCard({
      source: { id: 'src-otro', sha1: 'd'.repeat(40), location: 'docs/otro.md' },
      toolRun: { runId: 'run-2', tool: 'pinecone', model: 'o3', provider: 'openai' },
      observedAt: '2026-11-27T00:00:00Z',
    });
    const summary = summarizeCards([newer, older]);
    assert.equal(summary.count, 2);
    assert.deepEqual([...summary.sources], [`src-otro@${'d'.repeat(40)}`, `src-1@${'a'.repeat(40)}`].sort());
    assert.deepEqual([...summary.tools], ['box', 'pinecone']);
    assert.deepEqual([...summary.models], ['gpt-5', 'o3']);
    assert.deepEqual([...summary.sprites], ['sprite-1']);
    assert.equal(summary.earliestObservedAt, '2026-01-01T00:00:00Z');
    assert.equal(summary.latestObservedAt, '2026-11-27T00:00:00Z');
    const text = renderCardSummaryText(summary);
    assert.match(text, /Tarjetas: 2/);
    assert.match(text, /Fuentes \(2\)/);
  });

  it('los reportes rechazan tarjetas inválidas en vez de silenciarlas', () => {
    const invalid = { ...READ_CARD, source: { ...READ_CARD.source, sha1: 'mal' } } as ProvenanceCard;
    assert.throws(() => summarizeCards([invalid]), (e: unknown) => isProvenanceError(e, 'invalid_card'));
  });
});
