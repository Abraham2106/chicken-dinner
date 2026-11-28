import { test } from 'node:test';
import { OllamaCloudClient } from '../src/client.ts';
import { fetchTransport } from '../src/transport.ts';
import { assertClientContract } from './contract.ts';
import { jsonReply, ndjsonReply, startFakeOllama } from './fakes/ollama-server.ts';

const usage = {
  prompt_eval_count: 11,
  prompt_eval_cached_count: 8,
  eval_count: 18,
  total_duration: 174_000_000,
};

test('contrato del cliente contra servidor Ollama falso', async () => {
  const fake = await startFakeOllama({
    handler: (request) => {
      switch (request.path) {
        case '/api/tags':
          return jsonReply({ models: [{ name: 'gemma4', model: 'gemma4', size: 1 }] });
        case '/api/generate':
          return jsonReply({ model: 'gemma4', response: 'generado', done: true, ...usage });
        case '/api/chat':
          if (JSON.parse(request.body).stream === false) {
            return jsonReply({
              model: 'gemma4',
              message: { role: 'assistant', content: 'respuesta' },
              done: true,
              ...usage,
            });
          }
          return ndjsonReply([
            { message: { role: 'assistant', content: 'res' }, done: false },
            { message: { role: 'assistant', content: 'puesta' }, done: false },
            { message: { role: 'assistant', content: '' }, done: true, ...usage },
          ]);
        default:
          return jsonReply({ error: 'ruta desconocida' }, 404);
      }
    },
  });
  try {
    const client = new OllamaCloudClient({
      auth: { kind: 'token', token: 'local', baseUrl: fake.baseUrl },
      transport: fetchTransport(),
    });
    await assertClientContract(client, {
      model: 'gemma4',
      chatText: 'respuesta',
      generateText: 'generado',
      tags: [{ name: 'gemma4', model: 'gemma4', size: 1, modifiedAt: undefined, digest: undefined, details: undefined }],
    });
  } finally {
    await fake.close();
  }
});
