// Los fakes son implementaciones reales en memoria, no mocks que fingen una
// respuesta: pasan el mismo contrato que cualquier otro store/API.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDecisionApi, createMemoryRoutePolicyStore } from '../src/testing.ts';
import { routePolicyContract } from './contract.ts';

routePolicyContract('fake precargado', () => createFakeDecisionApi([{
  id: 'pinecone-demo',
  version: 1,
  connector: 'pinecone',
  default: 'deny',
  rules: [{ id: 'solo-query', effect: 'allow', when: { path: '/query' } }],
}]));

it('el store en memoria aísla conectores y respeta remove', async () => {
  const store = createMemoryRoutePolicyStore();
  const mk = (connector: string) => ({
    id: `p-${connector}`,
    connector,
    version: 1 as const,
    description: null,
    defaultEffect: 'deny' as const,
    access: { allowAll: false, namePrefix: null, spriteLabels: [], allowedEndpoints: [], blockedEndpoints: [] },
    rules: [],
  });
  await store.put(mk('box'));
  await store.put(mk('pinecone'));
  assert.equal(store.size, 2);
  assert.equal((await store.get('box'))?.id, 'p-box');
  assert.equal((await store.list()).length, 2);
  assert.equal(await store.remove('box'), true);
  assert.equal(await store.get('box'), undefined);
  assert.equal(store.size, 1);
});

it('el fake precargado aplica su política desde el primer decide', async () => {
  const api = createFakeDecisionApi([{
    id: 'pre-cargada',
    version: 1,
    connector: 'github',
    default: 'allow',
    rules: [],
  }]);
  const decision = await api.decide({ connector: 'github', spriteName: 's', path: '/whatever' });
  assert.equal(decision.outcome, 'allow');
  assert.equal(decision.policyId, 'pre-cargada');
});
