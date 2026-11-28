// API de decisión: contrato, CRUD del store y separación entre "denegado" y
// "falló la API". Este último nunca se disfraza de 403 lógico.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compilePolicy,
  createDecisionApi,
  isRoutePolicyError,
  RoutePolicyError,
} from '../src/index.ts';
import {
  createFakeDecisionApi,
  createMemoryRoutePolicyStore,
  throwingRoutePolicyStore,
} from '../src/testing.ts';
import { routePolicyContract } from './contract.ts';

routePolicyContract('fake en memoria', () => createFakeDecisionApi());

it('la API expone CRUD y sustituye por conector', async () => {
  const store = createMemoryRoutePolicyStore();
  const api = createDecisionApi(store);
  const compiled = await api.setPolicy({
    id: 'box-agente',
    version: 1,
    connector: 'box',
    default: 'deny',
    rules: [],
  });
  assert.equal(compiled.connector, 'box');
  assert.equal(store.size, 1);
  assert.equal((await api.getPolicy('box'))?.id, 'box-agente');
  assert.equal(await api.getPolicy('pinecone'), undefined);

  const replacement = compilePolicy({
    id: 'box-nueva',
    version: 1,
    connector: 'box',
    default: 'allow',
    rules: [],
  });
  await api.putPolicy(replacement);
  assert.equal(store.size, 1);
  assert.equal((await api.listPolicies()).map((policy) => policy.id).join(','), 'box-nueva');
  assert.equal(await api.removePolicy('box'), true);
  assert.equal(await api.removePolicy('box'), false);
});

it('un fallo del store lanza decision_failed con la causa, no una decisión deny', async () => {
  const cause = new Error('store caído');
  const api = createDecisionApi(throwingRoutePolicyStore(cause));
  await assert.rejects(
    api.decide({ connector: 'github', spriteName: 'prod', path: '/repos' }),
    (error: unknown) => {
      assert.ok(isRoutePolicyError(error, 'decision_failed'));
      assert.equal((error as RoutePolicyError).cause, cause);
      return true;
    },
  );
});

it('una política inválida se rechaza con invalid_policy', async () => {
  const api = createFakeDecisionApi();
  await assert.rejects(
    api.setPolicy({ id: 'mala', version: 1, connector: 'github', rules: [{ id: 'r', effect: 'allow' }], access: { allowedEndpoints: ['/x/*/y'] } }),
    (error: unknown) => isRoutePolicyError(error, 'invalid_policy'),
  );
});
