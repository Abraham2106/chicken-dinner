// Servidor HTTP falso de Pinecone sobre node:http, en puerto efímero de
// 127.0.0.1. No contacta la red: imita control plane, inference y data plane
// (Documents API) y registra cada petición para comprobar cabeceras y rutas.
//   https://docs.pinecone.io/reference/api/2026-07/introduction
//   https://docs.fly.io/sprites/concepts/connectors

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { PineconeClientOptions } from './client.ts';
import type { HttpTransport } from './http.ts';
import { fetchTransport } from './http.ts';
import type { AuthMode } from './types.ts';

export const FAKE_TOKEN = 'fake-token-solo-para-tests';

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface FakeReply {
  readonly status: number;
  readonly contentType?: string;
  readonly body: string;
}

export interface FailureRule {
  readonly method?: string;
  readonly pathIncludes?: string;
  readonly status: number;
  readonly body?: string;
}

export interface FakePineconeState {
  readonly indexes: Map<string, Record<string, unknown>>;
  readonly documents: Map<string, Map<string, Record<string, unknown>>>;
  readonly describeCalls: Map<string, number>;
}

export interface FakePineconeOptions {
  readonly token?: string;
  readonly connectionId?: string;
  /** Si se da, el índice ya existe al arrancar (para probar reutilización). */
  readonly indexName?: string;
  /** Número de describes que devuelven ready:false antes de estar listo. */
  readonly readyAfterDescribes?: number;
  readonly onRequest?: (request: RecordedRequest, state: FakePineconeState) => FakeReply | undefined;
}

export interface FakePinecone {
  readonly origin: string;
  readonly controlBaseUrl: string;
  readonly inferenceBaseUrl: string;
  readonly indexHost: string;
  readonly gatewayBaseUrl: string;
  readonly connectionId: string;
  readonly token: string;
  readonly requests: readonly RecordedRequest[];
  readonly state: FakePineconeState;
  failNext(rule: FailureRule): void;
  clearFailures(): void;
  close(): Promise<void>;
}

export interface FakeHttp {
  readonly baseUrl: string;
  readonly requests: readonly RecordedRequest[];
  close(): Promise<void>;
}

function json(value: unknown, status = 200): FakeReply {
  return { status, contentType: 'application/json', body: JSON.stringify(value) };
}

function errorReply(code: string, message: string, status: number): FakeReply {
  return json({ error: { code, message }, status }, status);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function headerMap(request: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
    else if (Array.isArray(value)) out[key.toLowerCase()] = value.join(', ');
  }
  return out;
}

async function listen(server: Server): Promise<AddressInfo> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor falso sin puerto');
  return address;
}

function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

async function send(response: ServerResponse, reply: FakeReply): Promise<void> {
  response.writeHead(reply.status, { 'content-type': reply.contentType ?? 'application/json' });
  response.end(reply.body);
}

function attach(server: Server, requests: RecordedRequest[], handle: (request: RecordedRequest) => FakeReply | Promise<FakeReply>): void {
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const recorded: RecordedRequest = {
          method: req.method ?? 'GET',
          path: url.pathname,
          headers: headerMap(req),
          body: await readBody(req),
        };
        requests.push(recorded);
        await send(res, await handle(recorded));
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'fallo del servidor falso';
        await send(res, errorReply('UNKNOWN', message, 500));
      }
    })();
  });
}

/** Servidor genérico para probar transportes inyectados. */
export async function startFakeHttp(
  handler: (request: RecordedRequest) => FakeReply | Promise<FakeReply>,
): Promise<FakeHttp> {
  const requests: RecordedRequest[] = [];
  const server = createServer();
  attach(server, requests, handler);
  const address = await listen(server);
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => closeServer(server),
  };
}

function words(text: string): readonly string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1);
}

function scoreFor(text: string, query: string, kind: 'dense' | 'sparse', corpus: readonly string[]): number {
  const queryWords = words(query);
  const textWords = words(text);
  const present = queryWords.filter((word) => textWords.includes(word));
  if (kind === 'dense') return present.length / Math.max(1, queryWords.length) + present.length * 0.001;
  const documentFrequency = (word: string) => 1 + corpus.filter((other) => words(other).includes(word)).length;
  return present.reduce((sum, word) => sum + 1 / documentFrequency(word), 0);
}

export async function startFakePinecone(options: FakePineconeOptions = {}): Promise<FakePinecone> {
  const token = options.token ?? FAKE_TOKEN;
  const connectionId = options.connectionId ?? 'conn_test';
  const readyAfter = options.readyAfterDescribes ?? 0;
  const state: FakePineconeState = { indexes: new Map(), documents: new Map(), describeCalls: new Map() };
  const failures: FailureRule[] = [];
  const requests: RecordedRequest[] = [];
  const gatewayPrefix = `/v1/gateway/pinecone/${connectionId}`;
  let origin = '';

  function modelFor(name: string): Record<string, unknown> {
    return {
      name,
      host: new URL(origin).host,
      status: { ready: true, state: 'Ready' },
      schema: {
        fields: {
          content: {
            type: 'string',
            embed: { model: 'llama-text-embed-v2' },
            sparse_embed: { model: 'pinecone-sparse-english-v0' },
          },
        },
      },
      deletion_protection: 'disabled',
    };
  }

  function route(path: string): { mode: AuthMode; route: string } {
    if (path.startsWith(`${gatewayPrefix}/`)) {
      const rest = path.slice(gatewayPrefix.length);
      if (rest.startsWith('/control/')) return { mode: 'gateway', route: rest.slice('/control'.length) };
      if (rest.startsWith('/inference/')) return { mode: 'gateway', route: rest.slice('/inference'.length) };
      if (rest.startsWith('/data/')) return { mode: 'gateway', route: rest.slice('/data'.length).replace(/^\/[^/]+/, '') };
      return { mode: 'gateway', route: rest };
    }
    return { mode: 'token', route: path };
  }

  async function handle(recorded: RecordedRequest): Promise<FakeReply> {
    const { mode, route: path } = route(recorded.path);
    const auth = recorded.headers['api-key'];
    if (mode === 'gateway') {
      if (recorded.headers['authorization'] !== undefined || auth !== undefined) {
        return errorReply('FORBIDDEN', 'el gateway no acepta credenciales del Sprite', 403);
      }
    } else if (auth !== token) {
      return errorReply('UNAUTHENTICATED', 'Invalid API key', 401);
    }
    if (recorded.headers['x-pinecone-api-version'] === undefined) {
      return errorReply('INVALID_ARGUMENT', 'falta X-Pinecone-Api-Version', 400);
    }

    const failureIndex = failures.findIndex((rule) =>
      (rule.method === undefined || rule.method === recorded.method)
      && (rule.pathIncludes === undefined || path.includes(rule.pathIncludes)));
    if (failureIndex !== -1) {
      const [rule] = failures.splice(failureIndex, 1);
      if (rule !== undefined) {
        return {
          status: rule.status,
          contentType: 'application/json',
          body: rule.body ?? JSON.stringify({ error: { code: 'INTERNAL', message: 'fallo inyectado' }, status: rule.status }),
        };
      }
    }

    const override = options.onRequest?.(recorded, state);
    if (override !== undefined) return override;

    if (path === '/indexes' && recorded.method === 'GET') return json({ indexes: [...state.indexes.values()] });
    if (path === '/indexes' && recorded.method === 'POST') {
      const body = JSON.parse(recorded.body) as { name?: unknown };
      const name = typeof body.name === 'string' ? body.name : '';
      if (name === '') return errorReply('INVALID_ARGUMENT', 'name requerido', 400);
      if (state.indexes.has(name)) return errorReply('ALREADY_EXISTS', 'Resource already exists.', 409);
      const model = modelFor(name);
      state.indexes.set(name, model);
      return json(model, 201);
    }

    const describeMatch = /^\/indexes\/([^/]+)$/.exec(path);
    if (describeMatch !== null) {
      const name = decodeURIComponent(describeMatch[1] ?? '');
      const model = state.indexes.get(name);
      if (model === undefined) return errorReply('NOT_FOUND', `Index ${name} not found.`, 404);
      if (recorded.method === 'DELETE') {
        state.indexes.delete(name);
        return { status: 204, body: '' };
      }
      const calls = (state.describeCalls.get(name) ?? 0) + 1;
      state.describeCalls.set(name, calls);
      if (calls <= readyAfter) return json({ ...model, status: { ready: false, state: 'Initializing' } });
      return json(model);
    }

    if (path === '/embed' && recorded.method === 'POST') {
      const body = JSON.parse(recorded.body) as { model?: string; inputs?: { text?: string }[] };
      const model = body.model ?? 'multilingual-e5-large';
      const inputs = body.inputs ?? [];
      const sparse = model.includes('sparse');
      return json({
        model,
        vector_type: sparse ? 'sparse' : 'dense',
        data: inputs.map((_input, index) => sparse
          ? { vector_type: 'sparse', sparse_indices: [1, 2, 3], sparse_values: [0.4 - index * 0.01, 0.3, 0.2], sparse_tokens: ['alpha', 'beta', 'gamma'] }
          : { vector_type: 'dense', values: [0.1 + index / 100, 0.2, 0.3] }),
        usage: { total_tokens: inputs.length * 4 },
      });
    }

    if (path === '/rerank' && recorded.method === 'POST') {
      const body = JSON.parse(recorded.body) as { model?: string; documents?: unknown[] };
      const documents = body.documents ?? [];
      return json({
        model: body.model ?? 'bge-reranker-v2-m3',
        // Orden inverso a propósito: comprueba que el cliente respeta el rerank
        // en lugar de conservar el orden devuelto por la búsqueda.
        data: documents.map((document, index) => ({
          index,
          score: Number(((documents.length - index) / Math.max(1, documents.length)).toFixed(6)),
          document,
        })),
        usage: { rerank_units: 1 },
      });
    }

    if (state.indexes.size === 0) return errorReply('NOT_FOUND', 'índice inexistente', 404);

    const namespaceMatch = /^\/namespaces\/([^/]+)(?:\/(documents\/(?:upsert|search|fetch)))?$/.exec(path);
    if (namespaceMatch !== null) {
      const namespace = decodeURIComponent(namespaceMatch[1] ?? '');
      const operation = namespaceMatch[2];
      const existing = state.documents.get(namespace);
      if (operation === undefined && recorded.method === 'DELETE') {
        state.documents.delete(namespace);
        return { status: 204, body: '' };
      }
      // Las lecturas no crean namespaces: un namespace borrado sigue vacío
      // hasta el siguiente upsert, como en la API real.
      const store = existing ?? new Map<string, Record<string, unknown>>();
      if (operation === 'documents/upsert' && recorded.method === 'POST') {
        state.documents.set(namespace, store);
        const body = JSON.parse(recorded.body) as { documents?: Record<string, unknown>[] };
        const documents = body.documents ?? [];
        for (const document of documents) {
          const id = typeof document['_id'] === 'string' ? document['_id'] : '';
          store.set(id, document);
        }
        return json({ upserted_count: documents.length, usage: { embed_total_tokens: documents.length * 6 } }, 202);
      }
      if (operation === 'documents/search' && recorded.method === 'POST') {
        const body = JSON.parse(recorded.body) as { top_k?: number; score_by?: { type?: string; query?: string }[] };
        const kind = body.score_by?.[0]?.type === 'sparse_embed' ? 'sparse' : 'dense';
        const query = body.score_by?.[0]?.query ?? '';
        const corpus = [...store.values()].map((document) => String(document['content'] ?? ''));
        const matches = [...store.values()]
          .map((document) => ({ document, score: scoreFor(String(document['content'] ?? ''), query, kind, corpus) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score || String(a.document['_id']).localeCompare(String(b.document['_id'])))
          .slice(0, body.top_k ?? 10)
          .map((item) => ({ ...item.document, _score: item.score }));
        return json({ matches, namespace, usage: { read_units: matches.length, egress_bytes: 128 } });
      }
      if (operation === 'documents/fetch' && recorded.method === 'POST') {
        const body = JSON.parse(recorded.body) as { ids?: string[] };
        const documents: Record<string, unknown> = {};
        for (const id of body.ids ?? []) {
          const document = store.get(id);
          if (document !== undefined) documents[id] = document;
        }
        return json({ documents, namespace, usage: { read_units: Object.keys(documents).length, egress_bytes: 64 } });
      }
    }

    if (path === '/namespaces' && recorded.method === 'GET') {
      return json({
        namespaces: [...state.documents.entries()].map(([name, docs]) => ({ name, record_count: String(docs.size) })),
        total_count: state.documents.size,
      });
    }

    return errorReply('NOT_FOUND', `ruta no implementada: ${path}`, 404);
  }

  const server = createServer();
  attach(server, requests, handle);
  const address = await listen(server);
  origin = `http://127.0.0.1:${address.port}`;
  const host = new URL(origin).host;
  if (options.indexName !== undefined) state.indexes.set(options.indexName, modelFor(options.indexName));

  return {
    origin,
    controlBaseUrl: origin,
    inferenceBaseUrl: origin,
    indexHost: host,
    gatewayBaseUrl: `${origin}${gatewayPrefix}`,
    connectionId,
    token,
    requests,
    state,
    failNext(rule: FailureRule): void { failures.push(rule); },
    clearFailures(): void { failures.length = 0; },
    close: () => closeServer(server),
  };
}

/** Opciones listas para crear un cliente contra el servidor falso. */
export function clientOptionsFor(fake: FakePinecone, mode: AuthMode, transport: HttpTransport = fetchTransport()): PineconeClientOptions {
  if (mode === 'gateway') {
    return {
      auth: { kind: 'gateway', connectionId: fake.connectionId, baseUrl: fake.gatewayBaseUrl },
      transport,
    };
  }
  return {
    auth: {
      kind: 'token',
      token: fake.token,
      controlBaseUrl: fake.controlBaseUrl,
      inferenceBaseUrl: fake.inferenceBaseUrl,
      dataBaseUrl: fake.origin,
    },
    transport,
  };
}
