// Suite de contrato de RouteDecisionApi. Todo store/API debe pasarla,
// incluidas las pruebas negativas: el resultado esperado es deny con motivo.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { isRoutePolicyError, type RouteDecisionApi, type RoutePolicyDocument } from '../src/index.ts';

const GITHUB: RoutePolicyDocument = {
  id: 'github-lectura',
  version: 1,
  connector: 'github',
  description: 'Solo sprites etiquetados, endpoints de repos permitidos',
  default: 'deny',
  access: {
    spriteLabels: ['github'],
    allowedEndpoints: ['/repos/*'],
    blockedEndpoints: ['/repos/acme/website/admin/*'],
  },
  rules: [
    { id: 'allow-repos', effect: 'allow', when: { path: '/repos/**' }, reason: 'Repos autorizados' },
    { id: 'deny-secrets', effect: 'deny', priority: 10, when: { path: '/repos/**/secrets/**' } },
  ],
};

export function routePolicyContract(name: string, create: () => RouteDecisionApi): void {
  it(`${name}: sin política, deny por defecto con motivo no_policy`, async () => {
    const api = create();
    const decision = await api.decide({
      connector: 'box',
      spriteName: 'carter-agente',
      path: '/files',
    });
    assert.equal(decision.outcome, 'deny');
    assert.equal(decision.reasonCode, 'no_policy');
    assert.equal(decision.policyId, null);
  });

  it(`${name}: permite una ruta autorizada y devuelve regla y motivo`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    const decision = await api.decide({
      connector: 'github',
      spriteName: 'prod-agente',
      labels: ['github'],
      method: 'GET',
      path: '/repos/acme/website/issues',
    });
    assert.equal(decision.outcome, 'allow');
    assert.equal(decision.reasonCode, 'rule_allow');
    assert.equal(decision.ruleId, 'allow-repos');
    assert.match(decision.reason, /Repos autorizados/);
  });

  it(`${name}: endpoint bloqueado gana aunque coincida una regla allow`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    const decision = await api.decide({
      connector: 'github',
      spriteName: 'prod-agente',
      labels: ['github'],
      path: '/repos/acme/website/admin/token',
    });
    assert.equal(decision.outcome, 'deny');
    assert.equal(decision.reasonCode, 'endpoint_blocked');
  });

  it(`${name}: endpoint fuera de la lista permitida se deniega`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    const decision = await api.decide({
      connector: 'github',
      spriteName: 'prod-agente',
      labels: ['github'],
      path: '/users/acme',
    });
    assert.equal(decision.outcome, 'deny');
    assert.equal(decision.reasonCode, 'endpoint_not_allowed');
  });

  it(`${name}: sprite sin labels exigidos se deniega`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    const decision = await api.decide({
      connector: 'github',
      spriteName: 'intruso',
      path: '/repos/acme/website/issues',
    });
    assert.equal(decision.outcome, 'deny');
    assert.equal(decision.reasonCode, 'sprite_not_authorized');
  });

  it(`${name}: deny explícito gana sobre allow aunque tenga menor prioridad`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    const decision = await api.decide({
      connector: 'github',
      spriteName: 'prod-agente',
      labels: ['github'],
      path: '/repos/acme/website/secrets/api-key',
    });
    assert.equal(decision.outcome, 'deny');
    assert.equal(decision.reasonCode, 'explicit_deny');
    assert.equal(decision.ruleId, 'deny-secrets');
    assert.equal(decision.matched.length, 2);
  });

  it(`${name}: sustituye la política del conector y al borrar vuelve deny`, async () => {
    const api = create();
    await api.setPolicy(GITHUB);
    await api.setPolicy({
      id: 'github-abierto',
      version: 1,
      connector: 'github',
      default: 'allow',
      rules: [],
    });
    assert.equal((await api.listPolicies()).filter((policy) => policy.connector === 'github').length, 1);
    const allowed = await api.decide({ connector: 'github', spriteName: 'otro', path: '/anything' });
    assert.equal(allowed.outcome, 'allow');
    assert.equal(allowed.reasonCode, 'default_allow');
    assert.equal(await api.removePolicy('github'), true);
    const denied = await api.decide({ connector: 'github', spriteName: 'otro', path: '/repos' });
    assert.equal(denied.reasonCode, 'no_policy');
  });

  it(`${name}: petición mal formada lanza error tipado, no una decisión`, async () => {
    const api = create();
    await assert.rejects(
      api.decide({ connector: '', spriteName: 'prod', path: '/repos' }),
      (error: unknown) => isRoutePolicyError(error, 'invalid_request'),
    );
  });
}
