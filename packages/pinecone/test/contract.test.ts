// El mismo contrato se ejecuta contra el transporte directo (Api-Key) y contra
// el gateway de Sprites (sin credencial en el Sprite). Servidor node:http real
// en loopback; la llave usada es un literal de prueba, nunca una credencial.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createPineconeClient } from '../src/client.ts';
import { clientOptionsFor, startFakePinecone, type FakePinecone } from '../src/testing.ts';
import { assertPineconeContract } from './contract.ts';

describe('contrato del cliente Pinecone', () => {
  let fake: FakePinecone;

  before(async () => {
    fake = await startFakePinecone();
  });

  after(async () => {
    await fake.close();
  });

  it('modo directo con Api-Key', async () => {
    const client = createPineconeClient(clientOptionsFor(fake, 'token'));
    await assertPineconeContract(client, {
      indexName: 'contract-direct',
      namespace: 'direct-ns',
      requests: fake.requests,
      mode: 'token',
    });
  });

  it('modo gateway de Sprites sin Authorization', async () => {
    const client = createPineconeClient(clientOptionsFor(fake, 'gateway'));
    await assertPineconeContract(client, {
      indexName: 'contract-gateway',
      namespace: 'gateway-ns',
      requests: fake.requests,
      mode: 'gateway',
    });
  });
});
