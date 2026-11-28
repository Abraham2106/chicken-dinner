import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaCloudClient } from '../src/client.ts';
import { isOllamaError } from '../src/errors.ts';
import { fetchTransport } from '../src/transport.ts';
import { jsonReply, startFakeOllama } from './fakes/ollama-server.ts';

function clientFor(baseUrl: string): OllamaCloudClient {
  return new OllamaCloudClient({
    auth: { kind: 'token', token: 'local', baseUrl },
    transport: fetchTransport(),
  });
}

const model = {
  name: 'gemma4',
  model: 'gemma4',
  modified_at: '2025-10-03T23:34:03.409490317-07:00',
  size: 9_608_350_245,
  digest: 'c6eb396d',
  details: { family: 'gemma4', parameter_size: '8.0B' },
};

test('/api/tags parsea modelos y es GET sin cuerpo', async () => {
  const fake = await startFakeOllama({ handler: () => jsonReply({ models: [model] }) });
  try {
    const models = await clientFor(fake.baseUrl).tags();
    assert.equal(models.length, 1);
    assert.equal(models[0]?.name, 'gemma4');
    assert.equal(models[0]?.size, 9_608_350_245);
    assert.deepEqual(models[0]?.details, { family: 'gemma4', parameter_size: '8.0B' });
    assert.equal(fake.requests[0]?.method, 'GET');
    assert.equal(fake.requests[0]?.body, '');
  } finally {
    await fake.close();
  }
});

test('error en /api/tags nunca se convierte en lista vacía', async () => {
  for (const [status, code] of [[500, 'server'], [401, 'auth'], [404, 'not_found']] as const) {
    const fake = await startFakeOllama({
      handler: () => jsonReply({ error: 'sin acceso al catálogo' }, status),
    });
    try {
      await assert.rejects(
        () => clientFor(fake.baseUrl).tags(),
        (error: unknown) => isOllamaError(error, code),
      );
    } finally {
      await fake.close();
    }
  }
});

test('cuerpo sin models o malformado es error de protocolo', async () => {
  for (const body of [
    '{}',
    '{"models":"no-lista"}',
    '{"models":[{"size":1}]}',
    '[1,2]',
    '{"error":"catálogo no disponible","models":[]}',
  ]) {
    const fake = await startFakeOllama({
      handler: () => ({ status: 200, contentType: 'application/json', body }),
    });
    try {
      await assert.rejects(
        () => clientFor(fake.baseUrl).tags(),
        (error: unknown) => isOllamaError(error, 'protocol'),
      );
    } finally {
      await fake.close();
    }
  }
});
