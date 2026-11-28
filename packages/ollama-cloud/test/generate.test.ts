import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaCloudClient } from '../src/client.ts';
import { isOllamaError } from '../src/errors.ts';
import { fetchTransport, type HttpTransport } from '../src/transport.ts';
import { byteChunks, ndjsonText } from '../src/testing.ts';
import { jsonReply, ndjsonReply, startFakeOllama } from './fakes/ollama-server.ts';

function clientFor(baseUrl: string): OllamaCloudClient {
  return new OllamaCloudClient({
    auth: { kind: 'token', token: 'local', baseUrl },
    transport: fetchTransport(),
  });
}

const usage = {
  prompt_eval_count: 9,
  prompt_eval_cached_count: 6,
  eval_count: 4,
  total_duration: 90_000_000,
  eval_duration: 20_000_000,
};

test('/api/generate no streaming envía system/options y normaliza uso', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({
      model: 'gemma4',
      response: '22',
      done: true,
      done_reason: 'stop',
      ...usage,
    }),
  });
  try {
    const result = await clientFor(fake.baseUrl).generate({
      model: 'gemma4',
      prompt: '1+1',
      system: 'responde solo el número',
      options: { num_ctx: 2048, temperature: 0 },
    });
    const sent = JSON.parse(fake.requests[0]?.body ?? '{}');
    assert.equal(sent.stream, false);
    assert.equal(sent.system, 'responde solo el número');
    assert.equal(sent.options.num_ctx, 2048);
    assert.equal(result.response, '22');
    assert.equal(result.usage.promptEvalCachedCount, 6);
    assert.equal(result.firstTokenMs, null);
  } finally {
    await fake.close();
  }
});

test('/api/generate streaming incluye uso en el chunk final', async () => {
  const fake = await startFakeOllama({
    handler: () => ndjsonReply([
      { response: '2', done: false },
      { response: '2', done: false },
      { response: '', done: true, ...usage },
    ]),
  });
  try {
    const events = [];
    for await (const event of clientFor(fake.baseUrl).streamGenerate({ model: 'm', prompt: '1+1' })) {
      events.push(event.value);
    }
    assert.equal(events.map((event) => event.response).join(''), '22');
    assert.equal(events.at(-1)?.usage?.promptEvalCachedCount, 6);
    assert.equal(events.at(-1)?.done, true);
  } finally {
    await fake.close();
  }
});

test('/api/generate trocea la lectura larga por tiempo', async () => {
  const transport: HttpTransport = async () => {
    const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value) + '\n');
    return {
      status: 200,
      headers: {},
      body: (async function* () {
        for (let i = 0; i < 12; i += 1) {
          yield encode({ response: 'x', done: false, elapsed: i });
        }
        yield encode({ response: '', done: true, ...usage });
      })(),
    };
  };
  let tick = 0;
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
    clock: { now: () => (tick += 1) },
  });
  const slices = [];
  for await (const slice of client.streamGenerateSlices(
    { model: 'm', prompt: 'largo' },
    3,
  )) slices.push(slice);
  assert.ok(slices.length >= 4);
  assert.equal(slices.reduce((sum, slice) => sum + slice.events.length, 0), 13);
  assert.equal(slices.at(-1)?.reason, 'end');
});

test('error HTTP en /api/generate se lanza, no se devuelve como respuesta', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({ error: 'modelo no encontrado' }, 404),
  });
  try {
    await assert.rejects(
      () => clientFor(fake.baseUrl).generate({ model: 'inexistente', prompt: 'x' }),
      (error: unknown) => isOllamaError(error, 'not_found'),
    );
  } finally {
    await fake.close();
  }
});

test('streaming de generate con JSON roto falla con protocol', async () => {
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: byteChunks(ndjsonText([{ response: 'a', done: false }]) + '{roto', [11]),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
  });
  await assert.rejects(
    async () => {
      for await (const _event of client.streamGenerate({ model: 'm', prompt: 'x' })) {
        /* consume */
      }
    },
    (error: unknown) => isOllamaError(error, 'protocol'),
  );
});
