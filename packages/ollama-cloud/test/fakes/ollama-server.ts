// Servidor Ollama falso sobre node:http. Ninguna prueba sale de la máquina.
// Reproduce respuestas JSON, NDJSON y SSE documentadas en
// https://docs.ollama.com/api/chat , /api/generate , /api/tags , /api/errors
// y https://docs.ollama.com/api/openai-compatibility .

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface FakeReply {
  readonly status?: number;
  readonly contentType?: string;
  readonly body: string;
  readonly chunkSize?: number;
  readonly delayMs?: number;
}

export interface FakeOllamaOptions {
  readonly handler: (request: RecordedRequest) => FakeReply | Promise<FakeReply>;
}

export interface FakeOllama {
  readonly baseUrl: string;
  readonly requests: readonly RecordedRequest[];
  close(): Promise<void>;
}

export function jsonReply(value: unknown, status = 200): FakeReply {
  return { status, contentType: 'application/json', body: JSON.stringify(value) };
}

export function ndjsonReply(records: readonly unknown[], status = 200): FakeReply {
  const body = records.map((record) => JSON.stringify(record)).join('\n') + '\n';
  return { status, contentType: 'application/x-ndjson', body, chunkSize: 11 };
}

export function sseReply(records: readonly unknown[], done = true, status = 200): FakeReply {
  const frames = records.map((record) => `data: ${JSON.stringify(record)}\n\n`).join('');
  const body = done ? frames + 'data: [DONE]\n\n' : frames;
  return { status, contentType: 'text/event-stream', body, chunkSize: 9 };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function headerMap(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
    else if (Array.isArray(value)) out[key.toLowerCase()] = value.join(', ');
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function send(serverResponse: ServerResponse, reply: FakeReply): Promise<void> {
  const headers: Record<string, string> = {};
  const contentType = reply.contentType ?? 'application/json';
  headers['content-type'] = contentType;
  serverResponse.writeHead(reply.status ?? 200, headers);
  const size = reply.chunkSize ?? (reply.body.length || 1);
  for (let offset = 0; offset < reply.body.length; offset += size) {
    serverResponse.write(reply.body.slice(offset, offset + size));
    if (reply.delayMs !== undefined) await sleep(reply.delayMs);
  }
  serverResponse.end();
}

export async function startFakeOllama(options: FakeOllamaOptions): Promise<FakeOllama> {
  const requests: RecordedRequest[] = [];
  let server: Server;
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const recorded: RecordedRequest = {
        method: req.method ?? 'GET',
        path: url.pathname,
        headers: headerMap(req),
        body: await readBody(req),
      };
      requests.push(recorded);
      await send(res, await options.handler(recorded));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'fallo del servidor falso';
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor falso sin puerto');
  return {
    baseUrl: `http://127.0.0.1:${(address as AddressInfo).port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }),
  };
}
