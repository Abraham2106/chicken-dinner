// Arranque del servidor de referencia: valida antes de abrir el puerto,
// acepta ambos puertos de entrada y rechaza opciones inválidas con códigos.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isProofSiteError, ProofSiteError } from '../src/errors.ts';
import { createMemoryFactsSource } from '../src/source.ts';
import { startProofSiteServer } from '../src/server.ts';
import { failingSource, factsJsonFixture, validFactsFixture } from '../src/testing.ts';
import type { ProofSiteServerOptions } from '../src/server.ts';

test('startProofSiteServer admite facts ya validados', async () => {
  const server = await startProofSiteServer({ facts: validFactsFixture() });
  try {
    assert.equal(server.document.facts.length, 6);
    assert.ok(server.port > 0);
    const response = await fetch(`${server.url}/judge/60s`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('Juez · 60 s'));
  } finally {
    await server.close();
  }
});

test('startProofSiteServer admite un FactsSource que entrega texto JSON', async () => {
  const server = await startProofSiteServer({
    source: { name: 'texto', load: async () => factsJsonFixture() },
  });
  try {
    assert.equal(server.document.project, validFactsFixture().project);
    const response = await fetch(`${server.url}/ESTADO.md`);
    assert.equal(response.status, 200);
  } finally {
    await server.close();
  }
});

test('un source que falla impide el arranque y propaga su código', async () => {
  await assert.rejects(
    startProofSiteServer({ source: failingSource(new ProofSiteError('io', 'disco caído')) }),
    (error: unknown) => isProofSiteError(error, 'io'),
  );
  await assert.rejects(
    startProofSiteServer({ source: createMemoryFactsSource('{') }),
    (error: unknown) => isProofSiteError(error, 'invalid_facts'),
  );
});

test('las opciones del servidor se validan estrictamente', async () => {
  const invalid: readonly ProofSiteServerOptions[] = [
    {},
    { facts: validFactsFixture(), source: createMemoryFactsSource(validFactsFixture()) },
    { facts: validFactsFixture(), port: -1 },
    { facts: validFactsFixture(), port: 70000 },
    { facts: validFactsFixture(), host: '   ' },
    { facts: validFactsFixture(), extra: true } as ProofSiteServerOptions,
  ];
  for (const options of invalid) {
    await assert.rejects(
      startProofSiteServer(options),
      (error: unknown) => isProofSiteError(error, 'invalid_option'),
    );
  }
});
