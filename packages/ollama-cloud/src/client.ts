// Cliente de Ollama Cloud. Solo node:* y fetch; sin dependencias de runtime.
// Docs API nativa: https://docs.ollama.com/api
//   /api/chat   https://docs.ollama.com/api/chat
//   /api/generate https://docs.ollama.com/api/generate
//   /api/tags   https://docs.ollama.com/api/tags
//   NDJSON      https://docs.ollama.com/api/streaming
//   uso         https://docs.ollama.com/api/usage.md
//   errores     https://docs.ollama.com/api/errors
// Compatibilidad OpenAI: https://docs.ollama.com/api/openai-compatibility
// Sprites gateway: https://ollama.com/blog/fly-io-sprites
// Prefijo estable: https://ollama.com/blog/open-models-long-horizon-agents

import { apiErrorMessage, errorFromResponse, isRecord, OllamaError, type JsonRecord } from './errors.ts';
import {
  assertStreamDone,
  isDoneRecord,
  NdjsonDecoder,
  parseJsonLine,
  SseDecoder,
  TimeSlicer,
} from './ndjson.ts';
import {
  fetchTransport,
  readAllText,
  resolveEndpoint,
  safeBody,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type OllamaAuth,
  type RemoteEndpoint,
} from './transport.ts';
import { normalizeNativeUsage, normalizeOpenAiUsage } from './usage.ts';
import type {
  ChatEvent,
  ChatMessage,
  ChatRequest,
  ChatResult,
  GenerateEvent,
  GenerateRequest,
  GenerateResult,
  ModelOptions,
  ModelSummary,
  OpenAiChatRequest,
  OpenAiChatResult,
  OpenAiStreamEvent,
  TimeSlice,
  TimedEvent,
  ToolCall,
} from './types.ts';

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => performance.now() };

export interface OllamaClientOptions {
  readonly auth: OllamaAuth;
  readonly transport?: HttpTransport;
  readonly clock?: Clock;
  readonly sliceMs?: number;
  readonly provider?: string;
}

function stringOrUndefined(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new OllamaError('protocol', `${field} no es una cadena`);
  }
  return value;
}

function numberOrUndefined(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new OllamaError('protocol', `${field} no es un número válido`);
  }
  return value;
}

function parseToolCalls(value: unknown): readonly ToolCall[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new OllamaError('protocol', 'tool_calls no es una lista');
  return value.map((entry) => {
    if (!isRecord(entry) || !isRecord(entry['function'])) {
      throw new OllamaError('protocol', 'tool_call sin function');
    }
    const fn = entry['function'];
    if (typeof fn['name'] !== 'string') throw new OllamaError('protocol', 'tool_call sin nombre');
    return {
      function: {
        name: fn['name'],
        description: stringOrUndefined(fn['description'], 'tool_call.function.description'),
        arguments: fn['arguments'],
      },
    };
  });
}

function parseOpenAiToolCalls(value: unknown): readonly ToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new OllamaError('protocol', 'tool_calls de OpenAI no es una lista');
  return value.map((entry) => {
    if (!isRecord(entry) || !isRecord(entry['function'])) {
      throw new OllamaError('protocol', 'tool_call de OpenAI sin function');
    }
    const fn = entry['function'];
    if (typeof fn['name'] !== 'string') {
      throw new OllamaError('protocol', 'tool_call de OpenAI sin nombre');
    }
    let args: unknown = fn['arguments'];
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch (cause) {
        throw new OllamaError('protocol', 'argumentos de tool_call no son JSON', { cause });
      }
    }
    return { function: { name: fn['name'], arguments: args } };
  });
}

function nativeChatBody(request: ChatRequest, stream: boolean): JsonRecord {
  const body: JsonRecord = { model: request.model, messages: request.messages, stream };
  if (request.options !== undefined) body['options'] = request.options;
  if (request.tools !== undefined) body['tools'] = request.tools;
  if (request.think !== undefined) body['think'] = request.think;
  if (request.format !== undefined) body['format'] = request.format;
  if (request.keep_alive !== undefined) body['keep_alive'] = request.keep_alive;
  return body;
}

function nativeGenerateBody(request: GenerateRequest, stream: boolean): JsonRecord {
  const body: JsonRecord = { model: request.model, prompt: request.prompt, stream };
  if (request.system !== undefined) body['system'] = request.system;
  if (request.suffix !== undefined) body['suffix'] = request.suffix;
  if (request.options !== undefined) body['options'] = request.options;
  if (request.think !== undefined) body['think'] = request.think;
  if (request.format !== undefined) body['format'] = request.format;
  if (request.keep_alive !== undefined) body['keep_alive'] = request.keep_alive;
  return body;
}

function openAiBody(request: OpenAiChatRequest, stream: boolean): JsonRecord {
  const body: JsonRecord = { model: request.model, messages: request.messages, stream };
  const fields: readonly (keyof OpenAiChatRequest)[] = [
    'temperature', 'top_p', 'seed', 'stop', 'max_tokens', 'response_format',
  ];
  for (const field of fields) {
    if (request[field] !== undefined) body[field] = request[field];
  }
  if (stream) body['stream_options'] = { include_usage: request.stream_options?.include_usage ?? true };
  return body;
}

export class OllamaCloudClient {
  readonly endpoint: RemoteEndpoint;
  readonly sliceMs: number;
  private readonly transport: HttpTransport;
  private readonly clock: Clock;

  constructor(options: OllamaClientOptions) {
    this.endpoint = resolveEndpoint(options.provider ?? 'ollama', options.auth);
    this.transport = options.transport ?? fetchTransport();
    this.clock = options.clock ?? systemClock;
    this.sliceMs = options.sliceMs ?? 25;
    if (!Number.isFinite(this.sliceMs) || this.sliceMs <= 0) {
      throw new OllamaError('invalid_request', 'sliceMs debe ser finito y mayor que cero');
    }
  }

  private url(path: string): string {
    return `${this.endpoint.baseUrl}${path}`;
  }

  private async request(path: string, body?: JsonRecord): Promise<HttpResponse> {
    const request: HttpRequest = {
      method: body === undefined ? 'GET' : 'POST',
      url: this.url(path),
      headers: this.endpoint.headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    const response = await this.transport(request);
    if (response.status < 200 || response.status >= 300) {
      throw errorFromResponse(response.status, await readAllText(response.body));
    }
    return response;
  }

  private async requestJson(path: string, body?: JsonRecord): Promise<JsonRecord> {
    const response = await this.request(path, body);
    const text = await readAllText(response.body);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (cause) {
      throw new OllamaError('protocol', `${path}: JSON inválido`, { cause });
    }
    if (!isRecord(parsed)) throw new OllamaError('protocol', `${path}: se esperaba un objeto JSON`);
    const detail = apiErrorMessage(text);
    if (detail !== undefined) {
      throw new OllamaError('protocol', `${path}: error del proveedor: ${detail}`);
    }
    return parsed;
  }

  private async *requestNdjson(path: string, body: JsonRecord): AsyncGenerator<JsonRecord> {
    const response = await this.request(path, body);
    const decoder = new NdjsonDecoder();
    for await (const chunk of safeBody(response.body)) {
      for (const line of decoder.push(chunk)) yield parseJsonLine(line);
    }
    const tail = decoder.finish();
    if (tail !== undefined) yield parseJsonLine(tail);
  }

  private async *requestSse(path: string, body: JsonRecord): AsyncGenerator<string> {
    const response = await this.request(path, body);
    const decoder = new SseDecoder();
    for await (const chunk of safeBody(response.body)) {
      for (const frame of decoder.push(chunk)) yield frame;
    }
    const tail = decoder.finish();
    if (tail !== undefined) yield tail;
  }

  async chat(request: ChatRequest): Promise<ChatResult> {
    const raw = await this.requestJson('/api/chat', nativeChatBody(request, false));
    const message = raw['message'];
    if (!isRecord(message) || typeof message['content'] !== 'string') {
      throw new OllamaError('protocol', '/api/chat: falta message.content');
    }
    if (raw['done'] !== true) throw new OllamaError('protocol', '/api/chat: falta done=true');
    return {
      model: stringOrUndefined(raw['model'], 'model') ?? request.model,
      createdAt: stringOrUndefined(raw['created_at'], 'created_at'),
      content: message['content'],
      thinking: stringOrUndefined(message['thinking'], 'message.thinking'),
      toolCalls: parseToolCalls(message['tool_calls']),
      doneReason: stringOrUndefined(raw['done_reason'], 'done_reason'),
      usage: normalizeNativeUsage(raw),
      firstTokenMs: null,
    };
  }

  async *streamChat(request: ChatRequest): AsyncGenerator<TimedEvent<ChatEvent>> {
    const start = this.clock.now();
    let firstTokenMs: number | null = null;
    let sawDone = false;
    for await (const raw of this.requestNdjson('/api/chat', nativeChatBody(request, true))) {
      const message = raw['message'];
      if (!isRecord(message)) throw new OllamaError('protocol', '/api/chat: falta message');
      const content = stringOrUndefined(message['content'], 'message.content') ?? '';
      const thinking = stringOrUndefined(message['thinking'], 'message.thinking') ?? '';
      const toolCalls = parseToolCalls(message['tool_calls']);
      if (firstTokenMs === null && (content.length > 0 || thinking.length > 0 || toolCalls.length > 0)) {
        firstTokenMs = this.clock.now() - start;
      }
      const done = isDoneRecord(raw);
      if (done) sawDone = true;
      yield {
        value: {
          content,
          thinking,
          toolCalls,
          done,
          doneReason: stringOrUndefined(raw['done_reason'], 'done_reason'),
          usage: done ? normalizeNativeUsage(raw) : undefined,
          firstTokenMs,
        },
        elapsedMs: this.clock.now() - start,
      };
    }
    assertStreamDone(sawDone);
  }

  async *streamChatSlices(
    request: ChatRequest,
    sliceMs: number = this.sliceMs,
  ): AsyncGenerator<TimeSlice<ChatEvent>> {
    const slicer = new TimeSlicer<ChatEvent>({ sliceMs });
    for await (const event of this.streamChat(request)) {
      const ready = slicer.push(event);
      if (ready !== null) yield ready;
    }
    const last = slicer.flush();
    if (last !== null) yield last;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const raw = await this.requestJson('/api/generate', nativeGenerateBody(request, false));
    if (typeof raw['response'] !== 'string') {
      throw new OllamaError('protocol', '/api/generate: falta response');
    }
    if (raw['done'] !== true) throw new OllamaError('protocol', '/api/generate: falta done=true');
    return {
      model: stringOrUndefined(raw['model'], 'model') ?? request.model,
      createdAt: stringOrUndefined(raw['created_at'], 'created_at'),
      response: raw['response'],
      thinking: stringOrUndefined(raw['thinking'], 'thinking'),
      doneReason: stringOrUndefined(raw['done_reason'], 'done_reason'),
      usage: normalizeNativeUsage(raw),
      firstTokenMs: null,
    };
  }

  async *streamGenerate(request: GenerateRequest): AsyncGenerator<TimedEvent<GenerateEvent>> {
    const start = this.clock.now();
    let firstTokenMs: number | null = null;
    let sawDone = false;
    for await (const raw of this.requestNdjson('/api/generate', nativeGenerateBody(request, true))) {
      const response = stringOrUndefined(raw['response'], 'response') ?? '';
      const thinking = stringOrUndefined(raw['thinking'], 'thinking') ?? '';
      if (firstTokenMs === null && (response.length > 0 || thinking.length > 0)) {
        firstTokenMs = this.clock.now() - start;
      }
      const done = isDoneRecord(raw);
      if (done) sawDone = true;
      yield {
        value: {
          response,
          thinking,
          done,
          doneReason: stringOrUndefined(raw['done_reason'], 'done_reason'),
          usage: done ? normalizeNativeUsage(raw) : undefined,
          firstTokenMs,
        },
        elapsedMs: this.clock.now() - start,
      };
    }
    assertStreamDone(sawDone);
  }

  async *streamGenerateSlices(
    request: GenerateRequest,
    sliceMs: number = this.sliceMs,
  ): AsyncGenerator<TimeSlice<GenerateEvent>> {
    const slicer = new TimeSlicer<GenerateEvent>({ sliceMs });
    for await (const event of this.streamGenerate(request)) {
      const ready = slicer.push(event);
      if (ready !== null) yield ready;
    }
    const last = slicer.flush();
    if (last !== null) yield last;
  }

  async chatCompletions(request: OpenAiChatRequest): Promise<OpenAiChatResult> {
    const raw = await this.requestJson('/v1/chat/completions', openAiBody(request, false));
    const choices = raw['choices'];
    if (!Array.isArray(choices) || !isRecord(choices[0])) {
      throw new OllamaError('protocol', '/v1/chat/completions:choices vacío o inválido');
    }
    const choice = choices[0];
    const message = choice['message'];
    if (!isRecord(message)) throw new OllamaError('protocol', '/v1/chat/completions: falta message');
    const content = message['content'];
    if (content !== null && typeof content !== 'string') {
      throw new OllamaError('protocol', 'content de OpenAI no es cadena ni null');
    }
    return {
      model: stringOrUndefined(raw['model'], 'model') ?? request.model,
      content: typeof content === 'string' ? content : '',
      toolCalls: parseOpenAiToolCalls(message['tool_calls']),
      finishReason: stringOrUndefined(choice['finish_reason'], 'finish_reason'),
      usage: normalizeOpenAiUsage(raw['usage']),
    };
  }

  async *streamChatCompletions(
    request: OpenAiChatRequest,
  ): AsyncGenerator<TimedEvent<OpenAiStreamEvent>> {
    const start = this.clock.now();
    let firstTokenMs: number | null = null;
    let sawDone = false;
    for await (const frame of this.requestSse('/v1/chat/completions', openAiBody(request, true))) {
      if (frame === '[DONE]') {
        sawDone = true;
        continue;
      }
      const raw = parseJsonLine(frame, '/v1/chat/completions');
      const choices = raw['choices'];
      let content = '';
      let toolCalls: readonly ToolCall[] = [];
      let finishReason: string | undefined;
      if (Array.isArray(choices) && isRecord(choices[0])) {
        const choice = choices[0];
        const delta = isRecord(choice['delta']) ? choice['delta'] : {};
        const deltaContent = delta['content'];
        if (typeof deltaContent === 'string') content = deltaContent;
        toolCalls = parseOpenAiToolCalls(delta['tool_calls']);
        finishReason = stringOrUndefined(choice['finish_reason'], 'finish_reason');
        if (finishReason !== undefined) sawDone = true;
      }
      const usage = raw['usage'] === undefined ? undefined : normalizeOpenAiUsage(raw['usage']);
      if (firstTokenMs === null && (content.length > 0 || toolCalls.length > 0)) {
        firstTokenMs = this.clock.now() - start;
      }
      yield {
        value: { content, toolCalls, finishReason, usage, firstTokenMs },
        elapsedMs: this.clock.now() - start,
      };
    }
    assertStreamDone(sawDone);
  }

  async tags(): Promise<readonly ModelSummary[]> {
    const raw = await this.requestJson('/api/tags');
    const models = raw['models'];
    if (!Array.isArray(models)) throw new OllamaError('protocol', '/api/tags: falta models');
    return models.map((entry) => {
      if (!isRecord(entry)) throw new OllamaError('protocol', '/api/tags: modelo inválido');
      const name = stringOrUndefined(entry['name'], 'name');
      const model = stringOrUndefined(entry['model'], 'model');
      if (name === undefined && model === undefined) {
        throw new OllamaError('protocol', '/api/tags: modelo sin nombre');
      }
      const details = entry['details'];
      return {
        name: name ?? model!,
        model: model ?? name!,
        modifiedAt: stringOrUndefined(entry['modified_at'], 'modified_at'),
        size: numberOrUndefined(entry['size'], 'size'),
        digest: stringOrUndefined(entry['digest'], 'digest'),
        details: details === undefined ? undefined : isRecord(details) ? details : (() => {
          throw new OllamaError('protocol', '/api/tags: details inválido');
        })(),
      };
    });
  }
}

// Crea un cliente con un transporte falso (útil con servidores node:http).
export function createClient(options: OllamaClientOptions): OllamaCloudClient {
  return new OllamaCloudClient(options);
}

export type { ModelOptions, ChatMessage };
