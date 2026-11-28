// Motor puro: validación, precedencia deny, política de acceso del connector
// y compilación de reglas como datos o como código. Sin I/O.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compileEndpointPattern,
  compilePathGlob,
  compilePolicy,
  decide,
  evaluate,
  isRoutePolicyError,
  parseRequest,
  type RouteRequest,
} from '../src/index.ts';

function request(overrides: Record<string, unknown> = {}) {
  return parseRequest({
    connector: 'github',
    spriteName: 'prod-agente',
    labels: ['github'],
    method: 'get',
    path: '/repos/acme/website/issues',
    ...overrides,
  });
}

it('parseRequest normaliza y rechaza entradas inválidas con error tipado', () => {
  const normalized = request();
  assert.equal(normalized.method, 'GET');
  assert.equal(normalized.connectionId, null);
  assert.deepEqual(normalized.labels, ['github']);
  assert.throws(
    () => parseRequest({ connector: 'x', spriteName: 's', path: 'repos', unknown: 1 }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_request'),
  );
  assert.throws(
    () => parseRequest({ connector: 'x', spriteName: 's' }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_request'),
  );
  assert.throws(
    () => parseRequest({ connector: 'x', spriteName: 's', path: '/', method: 'GE T' }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_request'),
  );
});

it('compilePolicy valida versión, ids, efectos y patrones', () => {
  const base = { id: 'p', version: 1, connector: 'github', rules: [] };
  assert.throws(
    () => compilePolicy({ ...base, version: 2 }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
  assert.throws(
    () => compilePolicy({ ...base, extra: true }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
  assert.throws(
    () => compilePolicy({
      ...base,
      rules: [
        { id: 'dup', effect: 'allow' },
        { id: 'dup', effect: 'deny' },
      ],
    }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
  assert.throws(
    () => compilePolicy({ ...base, rules: [{ id: 'r', effect: 'maybe' }] }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
  assert.throws(
    () => compilePolicy({
      ...base,
      access: { allowedEndpoints: ['/repos/*/issues'] },
    }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
});

it('sin política o con política de otro conector, deny con no_policy', () => {
  const r = request();
  assert.equal(decide(undefined, r).reasonCode, 'no_policy');
  const other = compilePolicy({ id: 'otra', version: 1, connector: 'box', rules: [] });
  assert.equal(decide(other, r).reasonCode, 'no_policy');
});

it('default deny y default allow cuando no coincide ninguna regla', () => {
  const deny = compilePolicy({ id: 'd', version: 1, connector: 'github', rules: [] });
  const allow = compilePolicy({ id: 'a', version: 1, connector: 'github', default: 'allow', rules: [] });
  assert.equal(evaluate(deny, request()).reasonCode, 'default_deny');
  assert.equal(evaluate(allow, request()).reasonCode, 'default_allow');
  assert.equal(evaluate(deny, request()).outcome, 'deny');
});

it('deny gana siempre, incluso con allow de mayor prioridad', () => {
  const policy = compilePolicy({
    id: 'precedencia',
    version: 1,
    connector: 'github',
    rules: [
      { id: 'amplio-allow', effect: 'allow', priority: 100, when: { path: '/repos/**' } },
      { id: 'estrecho-deny', effect: 'deny', priority: -5, when: { path: '/repos/**/secrets/**' } },
    ],
  });
  const decision = evaluate(policy, request({ path: '/repos/acme/website/secrets/key' }));
  assert.equal(decision.outcome, 'deny');
  assert.equal(decision.ruleId, 'estrecho-deny');
  assert.equal(decision.reasonCode, 'explicit_deny');
  assert.deepEqual(decision.matched.map((rule) => rule.id), ['estrecho-deny', 'amplio-allow']);
});

it('motivo de una regla allow se propaga tal cual', () => {
  const policy = compilePolicy({
    id: 'motivos',
    version: 1,
    connector: 'github',
    default: 'deny',
    rules: [{ id: 'ok', effect: 'allow', reason: 'Issues del repo público', when: { method: ['GET', 'POST'] } }],
  });
  const decision = evaluate(policy, request());
  assert.equal(decision.outcome, 'allow');
  assert.equal(decision.reason, 'Issues del repo público');
});

it('allow-all ignora prefijo y labels, pero no cambia el default deny', () => {
  const policy = compilePolicy({
    id: 'abierto',
    version: 1,
    connector: 'github',
    access: { allowAll: true, namePrefix: 'nunca-', spriteLabels: ['imposible'] },
    rules: [],
  });
  const decision = evaluate(policy, request({ spriteName: 'cualquiera', labels: [] }));
  assert.equal(decision.reasonCode, 'default_deny');
});

it('prefijo y labels se exigen a la vez', () => {
  const policy = compilePolicy({
    id: 'identidad',
    version: 1,
    connector: 'github',
    access: { namePrefix: 'prod-', spriteLabels: ['github', 'revisado'], allowedEndpoints: ['/*'] },
    default: 'allow',
    rules: [],
  });
  assert.equal(evaluate(policy, request({ spriteName: 'dev-agente' })).reasonCode, 'sprite_not_authorized');
  assert.equal(evaluate(policy, request({ labels: ['github'] })).reasonCode, 'sprite_not_authorized');
  assert.equal(evaluate(policy, request({ labels: ['github', 'revisado'] })).reasonCode, 'default_allow');
});

it('bloqueos se comprueban antes que permitidos y el prefijo no es substring', () => {
  const policy = compilePolicy({
    id: 'endpoints',
    version: 1,
    connector: 'github',
    access: { allowedEndpoints: ['/*'], blockedEndpoints: ['/admin/*'] },
    default: 'allow',
    rules: [],
  });
  assert.equal(evaluate(policy, request({ path: '/admin/secrets' })).reasonCode, 'endpoint_blocked');
  assert.equal(evaluate(policy, request({ path: '/public/issues' })).reasonCode, 'default_allow');
  assert.equal(evaluate(policy, request({ path: '/administration' })).reasonCode, 'default_allow');
});

it('patrones de endpoint: exacto, prefijo con * al final y rechazo de * interno', () => {
  const exact = compileEndpointPattern('/repos/acme');
  const prefix = compileEndpointPattern('/repos/*');
  assert.equal(exact('/repos/acme'), true);
  assert.equal(exact('/repos/acme/issues'), false);
  assert.equal(prefix('/repos/acme/issues'), true);
  assert.equal(prefix('/repos'), false);
  assert.throws(
    () => compileEndpointPattern('/repos/*/issues'),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
});

it('globs de regla: * un segmento, ** varios, ? un carácter', () => {
  assert.equal(compilePathGlob('/repos/*/issues')('/repos/acme/issues'), true);
  assert.equal(compilePathGlob('/repos/*/issues')('/repos/acme/website/issues'), false);
  assert.equal(compilePathGlob('/repos/**/issues')('/repos/acme/website/issues'), true);
  assert.equal(compilePathGlob('/file?.txt')('/file1.txt'), true);
  assert.equal(compilePathGlob('/file?.txt')('/file12.txt'), false);
});

it('reglas como código: predicate y when se combinan con AND', () => {
  const policy = compilePolicy({
    id: 'codigo',
    version: 1,
    connector: 'llm',
    default: 'deny',
    rules: [{
      id: 'solo-pequeno',
      effect: 'allow',
      when: { method: 'POST', path: '/v1/chat' },
      predicate: (r: RouteRequest) => r.attributes['tier'] === 'small',
    }],
  });
  const small = parseRequest({
    connector: 'llm', spriteName: 's', method: 'POST', path: '/v1/chat', attributes: { tier: 'small' },
  });
  const big = parseRequest({
    connector: 'llm', spriteName: 's', method: 'POST', path: '/v1/chat', attributes: { tier: 'big' },
  });
  const otherPath = parseRequest({
    connector: 'llm', spriteName: 's', method: 'POST', path: '/v1/embeddings', attributes: { tier: 'small' },
  });
  assert.equal(evaluate(policy, small).reasonCode, 'rule_allow');
  assert.equal(evaluate(policy, big).reasonCode, 'default_deny');
  assert.equal(evaluate(policy, otherPath).reasonCode, 'default_deny');
});
