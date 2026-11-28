// Fuentes reales: lectura de archivo, HTTP con transporte inyectado y HTTP
// contra un servidor node:http en localhost. Los fallos se tipan, nunca se
// disfrazan de "sin datos".

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isProofSiteError } from '../src/errors.ts';
import {
  createFileFactsSource,
  createHttpFactsSource,
  createMemoryFactsSource,
  loadFacts,
} from '../src/source.ts';
import { factsJsonFixture, recordingTransport, startFakeFactsServer, validFactsFixture } from '../src/testing.ts';

test('createFileFactsSource lee y valida un FACTS.json real', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'proof-site-source-'));
  try {
    const path = join(dir, 'FACTS.json');
    await writeFile(path, factsJsonFixture(), 'utf8');
    const document = await loadFacts(createFileFactsSource(path));
    assert.equal(document.facts.length, 6);
    assert.equal(document.project, validFactsFixture().project);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('un archivo ausente es un error io, no una lista vacía', async () => {
  await assert.rejects(
    loadFacts(createFileFactsSource(join(tmpdir(), 'proof-site-inexistente-2026.json'))),
    (error: unknown) => isProofSiteError(error, 'io'),
  );
});

test('un archivo con JSON inválido se rechaza como invalid_facts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'proof-site-source-'));
  try {
    const path = join(dir, 'FACTS.json');
    await writeFile(path, '{', 'utf8');
    await assert.rejects(
      loadFacts(createFileFactsSource(path)),
      (error: unknown) => isProofSiteError(error, 'invalid_facts'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('createFileFactsSource rechaza rutas vacías', () => {
  assert.throws(
    () => createFileFactsSource('  '),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
});

test('el transporte inyectado captura la petición y nunca envía Authorization', async () => {
  const recorded = recordingTransport();
  const source = createHttpFactsSource({
    url: 'https://example.invalid/FACTS.json',
    transport: recorded.transport,
    headers: { authorization: 'no-debe-salir', 'x-proyecto': 'prueba' },
  });
  const document = await loadFacts(source);
  assert.equal(document.facts.length, 6);
  assert.equal(recorded.calls.length, 1);
  assert.equal(recorded.calls[0]?.method, 'GET');
  assert.equal(recorded.calls[0]?.url.pathname, '/FACTS.json');
  assert.equal(recorded.calls[0]?.headers['authorization'], undefined);
  assert.equal(recorded.calls[0]?.headers['x-proyecto'], 'prueba');
});

test('createHttpFactsSource habla con un servidor node:http real', async () => {
  const server = await startFakeFactsServer(factsJsonFixture());
  try {
    const document = await loadFacts(createHttpFactsSource({ url: server.factsUrl }));
    assert.equal(document.facts.length, 6);
    assert.equal(server.hits, 1);
  } finally {
    await server.close();
  }
});

test('un HTTP 503 se tipa como remote con su status', async () => {
  const server = await startFakeFactsServer('', { status: 503 });
  try {
    await assert.rejects(
      loadFacts(createHttpFactsSource({ url: server.factsUrl })),
      (error: unknown) => isProofSiteError(error, 'remote') && (error as { status: number | null }).status === 503,
    );
  } finally {
    await server.close();
  }
});

test('un fallo de red se tipa como transport', async () => {
  const recorded = recordingTransport(() => {
    throw new Error('red caída');
  });
  await assert.rejects(
    loadFacts(createHttpFactsSource({ url: 'https://example.invalid/FACTS.json', transport: recorded.transport })),
    (error: unknown) => isProofSiteError(error, 'transport'),
  );
});

test('un cuerpo que no es UTF-8 se rechaza como invalid_facts', async () => {
  const recorded = recordingTransport(() => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new Uint8Array([0xff, 0xfe, 0xfd]),
  }));
  await assert.rejects(
    loadFacts(createHttpFactsSource({ url: 'https://example.invalid/FACTS.json', transport: recorded.transport })),
    (error: unknown) => isProofSiteError(error, 'invalid_facts'),
  );
});

test('las opciones HTTP se validan antes de construir la fuente', () => {
  assert.throws(
    () => createHttpFactsSource({ url: 'no es url' }),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
  assert.throws(
    () => createHttpFactsSource({ url: 'ftp://example.invalid/FACTS.json' }),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
  assert.throws(
    () => createHttpFactsSource({ url: 'https://example.invalid/', transport: 'no' as unknown as () => Promise<never> }),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
});

test('loadFacts acepta valores estructurados y rechaza fuentes inválidas', async () => {
  const document = await loadFacts(createMemoryFactsSource(validFactsFixture()));
  assert.equal(document.facts.length, 6);
  await assert.rejects(
    loadFacts({ name: 'rota', load: () => Promise.resolve({ schema: 9 }) }),
    (error: unknown) => isProofSiteError(error, 'invalid_facts'),
  );
  await assert.rejects(
    loadFacts(null as unknown as { name: string; load(): Promise<unknown> }),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
});
