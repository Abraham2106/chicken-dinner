import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaCloudClient } from '../src/client.ts';
import { isOllamaError } from '../src/errors.ts';
import { fetchTransport, type HttpTransport } from '../src/transport.ts';
import { byteChunks, createManualClock, ndjsonText } from '../src/testing.ts';
import { jsonReply, ndjsonReply, startFakeOllama } from './fakes/ollama-server.ts';

function clientFor(baseUrl: string, clock?: { now(): number }): OllamaCloudClient {
  return new OllamaCloudClient({
    auth: { kind: 'token', token: 'local', baseUrl },
    transport: fetchTransport(),
    ...(clock === undefined ? {} : { clock }),
  });
}

const usage = {
  prompt_eval_count: 11,
  prompt_eval_cached_count: 8,
  prompt_eval_duration: 13_000_000,
  eval_count: 18,
  eval_duration: 52_000_000,
  load_duration: 101_000_000,
  total_duration: 174_000_000,
};

test('/api/chat no streaming envía options y normaliza uso', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({
      model: 'gemma4',
      created_at: '2025-10-17T23:14:07.414671Z',
      message: { role: 'assistant', content: 'Hola', thinking: '', tool_calls: [] },
      done: true,
      done_reason: 'stop',
      ...usage,
    }),
  });
  try {
    const client = clientFor(fake.baseUrl);
    const result = await client.chat({
      model: 'gemma4',
      messages: [{ role: 'user', content: '¿por qué?' }],
      options: { num_ctx: 65_536, temperature: 0.3 },
    });
    const sent = JSON.parse(fake.requests[0]?.body ?? '{}');
    assert.equal(sent.stream, false);
    assert.equal(sent.options.num_ctx, 65_536);
    assert.equal(sent.options.temperature, 0.3);
    assert.equal(result.content, 'Hola');
    assert.equal(result.doneReason, 'stop');
    assert.equal(result.usage.promptEvalCachedCount, 8);
    assert.equal(result.usage.totalDurationNs, 174_000_000);
    assert.equal(result.firstTokenMs, null);
  } finally {
    await fake.close();
  }
});

test('/api/chat streaming NDJSON acumula texto y usa el chunk final', async () => {
  const fake = await startFakeOllama({
    handler: () => ndjsonReply([
      { model: 'gemma4', message: { role: 'assistant', content: 'Hola' }, done: false },
      { model: 'gemma4', message: { role: 'assistant', content: ' mundo' }, done: false },
      { model: 'gemma4', message: { role: 'assistant', content: '' }, done: true, ...usage },
    ]),
  });
  try {
    const client = clientFor(fake.baseUrl);
    const events = [];
    for await (const event of client.streamChat({
      model: 'gemma4',
      messages: [{ role: 'user', content: 'hola' }],
    })) events.push(event.value);
    assert.equal(events.map((e) => e.content).join(''), 'Hola mundo');
    assert.equal(events.at(-1)?.done, true);
    assert.equal(events.at(-1)?.usage?.evalCount, 18);
    assert.ok(events.every((e) => e.firstTokenMs !== null));
    const sent = JSON.parse(fake.requests[0]?.body ?? '{}');
    assert.equal(sent.stream, true);
  } finally {
    await fake.close();
  }
});

test('tiempo al primer token se mide con el reloj inyectado', async () => {
  const clock = createManualClock();
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: (async function* () {
      const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value) + '\n');
      yield encode({ message: { content: '' }, done: false });
      clock.advance(5);
      yield encode({ message: { content: 'primero' }, done: false });
      clock.advance(2);
      yield encode({ message: { content: '' }, done: true, ...usage });
    })(),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
    clock,
  });
  const events = [];
  for await (const event of client.streamChat({
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
  })) events.push(event.value);
  assert.equal(events[0]?.firstTokenMs, null);
  assert.equal(events[1]?.firstTokenMs, 5);
  assert.equal(events[2]?.firstTokenMs, 5);
});

test('error dentro del stream se propaga, no se convierte en texto parcial', async () => {
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: byteChunks(ndjsonText([
      { message: { content: 'parcial' }, done: false },
      { error: 'an error was encountered while running the model' },
    ]), [13]),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
  });
  await assert.rejects(
    async () => {
      for await (const _event of client.streamChat({ model: 'm', messages: [] })) {
        /* consume */
      }
    },
    (error: unknown) => isOllamaError(error, 'stream'),
  );
});

test('stream sin evento done es un fallo de protocolo', async () => {
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: byteChunks(ndjsonText([{ message: { content: 'a' }, done: false }]), [9]),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
  });
  await assert.rejects(
    async () => {
      for await (const _event of client.streamChat({ model: 'm', messages: [] })) {
        /* consume */
      }
    },
    (error: unknown) => isOllamaError(error, 'stream'),
  );
});

test('códigos HTTP de error se traducen a errores tipados con status', async () => {
  for (const [status, code] of [[429, 'rate_limited'], [401, 'auth'], [500, 'server']] as const) {
    const fake = await startFakeOllama({
      handler: () => jsonReply({ error: 'fallo del modelo' }, status),
    });
    try {
      const client = clientFor(fake.baseUrl);
      await assert.rejects(
        () => client.chat({ model: 'm', messages: [] }),
        (error: unknown) => isOllamaError(error, code) && (error as { status: number }).status === status,
      );
    } finally {
      await fake.close();
    }
  }
});

test('fallo de red al leer el cuerpo del stream es transport tipado', async () => {
  const transport: HttpTransport = async () => ({
    status: 200,
    headers: {},
    body: (async function* () {
      yield new TextEncoder().encode('{"message":{"content":"a"},"done":false}\n');
      throw new TypeError('socket cerrado');
    })(),
  });
  const client = new OllamaCloudClient({
    auth: { kind: 'gateway', connectionId: 'c1' },
    transport,
  });
  await assert.rejects(
    async () => {
      for await (const _event of client.streamChat({ model: 'm', messages: [] })) {
        /* consume */
      }
    },
    (error: unknown) => isOllamaError(error, 'transport'),
  );
});

test('respuesta 200 con error del proveedor se lanza, no se devuelve vacía', async () => {
  const fake = await startFakeOllama({
    handler: () => jsonReply({ error: 'modelo en mantenimiento' }),
  });
  try {
    await assert.rejects(
      () => clientFor(fake.baseUrl).chat({ model: 'm', messages: [] }),
      (error: unknown) => isOllamaError(error, 'protocol'),
    );
  } finally {
    await fake.close();
  }
});

test('respuesta JSON inválida es protocol, no una respuesta vacía', async () => {
  const fake = await startFakeOllama({
    handler: () => ({ status: 200, contentType: 'application/json', body: '{no json' }),
  });
  try {
    const client = clientFor(fake.baseUrl);
    await assert.rejects(
      () => client.chat({ model: 'm', messages: [] }),
      (error: unknown) => isOllamaError(error, 'protocol'),
    );
  } finally {
    await fake.close();
  }
});
