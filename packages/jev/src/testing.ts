// Servidor HTTP falso y transporte capturador para el puerto Jev.
// Escucha solo en 127.0.0.1:0; no imprime cabeceras, tokens ni cuerpos.
// Docs: https://docs.typesafe.ai/api/system-one.md
//       https://docs.typesafe.ai/api/list-models.md

import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';
import type { JsonValue } from './types.ts';

export interface RecordedJevRequest {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export type FakeReply = { readonly status?: number; readonly body: unknown };

export interface FakeJevOptions {
  readonly systemOne?: (body: unknown, request: RecordedJevRequest) => FakeReply | Promise<FakeReply>;
  readonly models?: (request: RecordedJevRequest) => FakeReply | Promise<FakeReply>;
}

export interface FakeJevServer {
  readonly baseUrl: string;
  readonly transport: HttpTransport;
  readonly requests: readonly RecordedJevRequest[];
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function headerMap(raw: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function lowerHeaders(raw: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) out[key.toLowerCase()] = value;
  return out;
}

async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  if (chunks.length === 0) return undefined;
  return Buffer.concat(chunks).toString('utf8');
}

function parseBody(body: string | undefined): unknown {
  if (body === undefined) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

function replyToResponse(reply: FakeReply): HttpResponse {
  const body = typeof reply.body === 'string'
    ? reply.body
    : JSON.stringify(reply.body ?? null);
  return {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
    body,
  };
}

// Cuerpo TypeSafe válido, calculado a partir de las preguntas recibidas: las
// claves de choice y el número de niveles de score salen del propio request.
export function defaultSystemOneBody(body: unknown): Record<string, unknown> {
  const raw = isRecord(body) ? body['questions'] : undefined;
  const questions = isRecord(raw) ? raw : {};
  const answers: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(questions)) {
    if (!isRecord(value)) continue;
    if (value['type'] === 'noul') {
      answers[name] = { type: 'noul', noul: 0.75 };
      continue;
    }
    if (value['type'] === 'choice') {
      const criteria = value['criteria'];
      const keys = isRecord(criteria) && Object.keys(criteria).length > 0 ? Object.keys(criteria) : ['a'];
      const probabilities: Record<string, number> = {};
      for (const key of keys) probabilities[key] = Number((1 / keys.length).toFixed(4));
      answers[name] = { type: 'choice', choice: keys[0], probabilities, confidence: 0.9 };
      continue;
    }
    if (value['type'] === 'score') {
      const criteria = Array.isArray(value['criteria']) ? value['criteria'] : [];
      const count = Math.max(1, criteria.length);
      const probabilities: Record<string, number> = {};
      const legend: Record<string, JsonValue> = {};
      for (let index = 0; index < count; index++) {
        const key = String(index);
        probabilities[key] = Number((1 / count).toFixed(4));
        const item = criteria[index];
        legend[key] = item === undefined ? key : item as JsonValue;
      }
      answers[name] = {
        type: 'score',
        score: Math.floor((count - 1) / 2),
        probabilities,
        confidence: 0.9,
        legend,
      };
    }
  }

  return { model: 'jev-latest', answers, usage: { input_tokens: 10, output_tokens: 2 } };
}

export function defaultModelsBody(): Record<string, unknown> {
  return {
    models: [{ name: 'jev-latest', description: 'Modelo Jev de pruebas', release_date: '2026-09-15' }],
  };
}

// Transporte local equivalente a fetchTransport: apunta al puerto efímero del
// servidor falso y nunca registra credenciales.
function localTransport(): HttpTransport {
  return async (request) => {
    let response: Response;
    try {
      response = await fetch(request.url, {
        method: request.method,
        headers: { ...request.headers },
        body: request.body,
      });
    } catch {
      throw new Error('fallo de red con el servidor falso');
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  };
}

async function respond(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  options: FakeJevOptions,
  requests: RecordedJevRequest[],
  getBaseUrl: () => string,
): Promise<void> {
  const url = new URL(incoming.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname;
  const method: 'GET' | 'POST' = incoming.method === 'POST' ? 'POST' : 'GET';
  const body = await readBody(incoming);
  const recorded: RecordedJevRequest = {
    method,
    url: `${getBaseUrl()}${url.pathname}${url.search}`,
    path,
    headers: headerMap(incoming.headers),
    ...(body === undefined ? {} : { body }),
  };
  requests.push(recorded);

  let reply: FakeReply;
  try {
    if (method === 'POST' && (path.endsWith('/v1/systemone') || path.endsWith('/api/v1/systemone'))) {
      const parsed = parseBody(body);
      reply = options.systemOne === undefined
        ? { body: defaultSystemOneBody(parsed) }
        : await options.systemOne(parsed, recorded);
    } else if (method === 'GET' && path.endsWith('/v1/models')) {
      reply = options.models === undefined
        ? { body: defaultModelsBody() }
        : await options.models(recorded);
    } else {
      reply = { status: 404, body: { error: 'ruta desconocida en el servidor falso' } };
    }
  } catch {
    reply = { status: 500, body: { error: 'fallo del servidor falso' } };
  }

  const result = replyToResponse(reply);
  outgoing.writeHead(result.status, result.headers);
  outgoing.end(result.body);
}

export async function startFakeJevServer(options: FakeJevOptions = {}): Promise<FakeJevServer> {
  const requests: RecordedJevRequest[] = [];
  let baseUrl = '';
  const server = createServer((incoming, outgoing) => {
    void respond(incoming, outgoing, options, requests, () => baseUrl);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no se pudo obtener el puerto del servidor falso');
  }
  baseUrl = `http://127.0.0.1:${(address as AddressInfo).port}`;

  return {
    baseUrl,
    transport: localTransport(),
    requests,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error));
        server.closeIdleConnections();
      });
    },
  };
}

export function recordingTransport(
  handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): { readonly transport: HttpTransport; readonly requests: readonly RecordedJevRequest[] } {
  const requests: RecordedJevRequest[] = [];
  const transport: HttpTransport = async (request) => {
    const recorded: RecordedJevRequest = {
      method: request.method,
      url: request.url.toString(),
      path: request.url.pathname,
      headers: lowerHeaders(request.headers),
      ...(request.body === undefined ? {} : { body: request.body }),
    };
    requests.push(recorded);
    const response = await handler(request);
    return {
      status: response.status,
      headers: lowerHeaders(response.headers),
      body: response.body,
    };
  };
  return { transport, requests };
}
