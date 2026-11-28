import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaCloudClient } from '../src/client.ts';
import { isOllamaError } from '../src/errors.ts';
import { fetchTransport, type HttpTransport } from '../src/transport.ts';
import { sseText } from '../src/testing.ts';
import { jsonReply, sseReply, startFakeOllama } from './fakes/ollama-server.ts';

function clientFor(baseUrl: string): OllamaCloudClient {
  return new OllamaCloudClient({
    auth: { kind: 'token', token: 'local', baseUrl },
    transport: fetchTransport(),
  });
}

test('/v1/chat/completions no streaming normaliza uso y herramientas', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({
      model: 'gemma4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: 'Hola',
          tool_calls: [{
            id: 'call_1',
            type: 'function',
            function: { name: 'sumar', arguments: '{"a":1}' },
          }],
        },
        finish_reason: 'stop',
      }],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 3,
        total_tokens: 15,
        prompt_tokens_details: { cached_tokens: 9 },
      },
    }),
  });
  try {
    const result = await clientFor(fake.baseUrl).chatCompletions({
      model: 'gemma4',
      messages: [{ role: 'user', content: 'hola' }],
      temperature: 0.1,
      max_tokens: 128,
    });
    const sent = JSON.parse(fake.requests[0]?.body ?? '{}');
    assert.equal(sent.temperature, 0.1);
    assert.equal(sent.max_tokens, 128);
    assert.equal(result.content, 'Hola');
    assert.equal(result.toolCalls[0]?.function.name, 'sumar');
    assert.deepEqual(result.toolCalls[0]?.function.arguments, { a: 1 });
    assert.equal(result.usage.promptEvalCount, 12);
    assert.equal(result.usage.promptEvalCachedCount, 9);
    assert.equal(result.usage.evalCount, 3);
  } finally {
    await fake.close();
  }
});

test('/v1/chat/completions streaming SSE con include_usage', async () => {
  const fake = await startFakeOllama({
    handler: () => sseReply([
      { choices: [{ delta: { content: 'Hola' }, finish_reason: null }] },
      { choices: [{ delta: { content: ' mundo' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 11,
          completion_tokens: 2,
          prompt_tokens_details: { cached_tokens: 8 },
        },
      },
    ]),
  });
  try {
    const events = [];
    for await (const event of clientFor(fake.baseUrl).streamChatCompletions({
      model: 'm',
      messages: [{ role: 'user', content: 'x' }],
    })) events.push(event.value);
    assert.equal(events.map((event) => event.content).join(''), 'Hola mundo');
    assert.equal(events.at(-1)?.usage?.promptEvalCachedCount, 8);
    assert.equal(events.at(-1)?.finishReason, undefined);
    const sent = JSON.parse(fake.requests[0]?.body ?? '{}');
    assert.equal(sent.stream_options.include_usage, true);
  } finally {
    await fake.close();
  }
});

test('SSE con CRLF y [DONE] se procesa desde un transporte en memoria', async () => {
  const payload = sseText([
    { choices: [{ delta: { content: 'a' }, finish_reason: null }] },
  ]).replace(/\n/g, '\r\n');
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: (async function* () {
      const bytes = new TextEncoder().encode(payload);
      for (let i = 0; i < bytes.byteLength; i += 5) yield bytes.slice(i, i + 5);
    })(),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
  });
  const events = [];
  for await (const event of client.streamChatCompletions({ model: 'm', messages: [] })) {
    events.push(event.value);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0]?.content, 'a');
});

test('choices vacío en compatibilidad OpenAI es un error, no una respuesta vacía', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({ model: 'm', choices: [] }),
  });
  try {
    await assert.rejects(
      () => clientFor(fake.baseUrl).chatCompletions({ model: 'm', messages: [] }),
      (error: unknown) => isOllamaError(error, 'protocol'),
    );
  } finally {
    await fake.close();
  }
});
