// Transporte falso de la API de records (2025-04), tal como la expone el
// conector Pinecone del gateway de Sprites (comprobado el 29 nov 2026):
// create-for-model y records/{upsert,search} responden, y la API de documents
// 2026-07 da 403. La relevancia es Jaccard de palabras: valida el protocolo,
// no la calidad del ranking de Pinecone.

import type { HttpResponse, HttpTransport } from './http.ts';

export interface FakeRecordsRequest {
  readonly method: string;
  readonly path: string;
  readonly version: string | undefined;
  readonly contentType: string | undefined;
  readonly hasAuth: boolean;
}

export interface FakeRecordsState {
  readonly requests: FakeRecordsRequest[];
  readonly namespaces: Map<string, Map<string, string>>;
  indexCreated: boolean;
  describesUntilReady: number;
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const reply = (status: number, body: unknown): HttpResponse =>
  ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function createFakeRecordsTransport(indexName = 'standing-test', describesUntilReady = 1): { transport: HttpTransport; state: FakeRecordsState } {
  const state: FakeRecordsState = { requests: [], namespaces: new Map(), indexCreated: false, describesUntilReady };
  const transport: HttpTransport = async (request) => {
    const url = new URL(request.url);
    const marker = '/pinecone/';
    const at = url.pathname.indexOf(marker);
    const path = at >= 0 ? url.pathname.slice(url.pathname.indexOf('/', at + marker.length)) : url.pathname;
    const headers = Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key.toLowerCase(), value]));
    const hasAuth = headers['authorization'] !== undefined || headers['api-key'] !== undefined;
    state.requests.push({ method: request.method, path, version: headers['x-pinecone-api-version'], contentType: headers['content-type'], hasAuth });
    if (hasAuth) return reply(403, { error: 'el gateway no acepta credenciales del Sprite' });
    if (path.includes('/documents/') || (request.method === 'POST' && path === '/indexes')) {
      return reply(403, { error: 'endpoint is not supported by the Pinecone connector' });
    }
    if (headers['x-pinecone-api-version'] !== '2025-04') return reply(400, { error: 'versión no soportada por el fake' });

    if (request.method === 'GET' && path === `/indexes/${indexName}`) {
      if (!state.indexCreated) return reply(404, { error: { code: 'NOT_FOUND', message: `Resource ${indexName} not found` } });
      const ready = state.describesUntilReady <= 0;
      state.describesUntilReady -= 1;
      return reply(200, {
        name: indexName, host: `${indexName}-x.svc.pinecone.io`,
        status: { ready, state: ready ? 'Ready' : 'Initializing' },
        embed: { model: 'llama-text-embed-v2', field_map: { text: 'content' } },
      });
    }
    if (request.method === 'POST' && path === '/indexes/create-for-model') {
      if (state.indexCreated) return reply(409, { error: { code: 'ALREADY_EXISTS' } });
      state.indexCreated = true;
      return reply(201, { name: indexName });
    }
    const data = /^\/indexes\/([^/]+)\/records\/namespaces\/([^/]+)\/(upsert|search)$/.exec(path);
    if (request.method === 'POST' && data && data[1] === indexName) {
      const namespace = decodeURIComponent(data[2]!);
      const records = state.namespaces.get(namespace) ?? new Map<string, string>();
      if (data[3] === 'upsert') {
        if (headers['content-type'] !== 'application/x-ndjson') return reply(400, { error: 'se esperaba NDJSON' });
        for (const line of (request.body ?? '').split('\n').filter(Boolean)) {
          const item = JSON.parse(line) as { _id: string; content: string };
          records.set(item._id, item.content);
        }
        state.namespaces.set(namespace, records);
        return { status: 201, headers: {}, body: '' };
      }
      const query = JSON.parse(request.body ?? '{}') as { query: { inputs: { text: string }; top_k: number } };
      const asked = words(query.query.inputs.text);
      const hits = [...records].map(([id, content]) => {
        const have = words(content);
        const shared = [...asked].filter((word) => have.has(word)).length;
        return { _id: id, _score: shared / new Set([...asked, ...have]).size, fields: { content } };
      }).sort((a, b) => b._score - a._score).slice(0, query.query.top_k);
      return reply(200, { result: { hits }, usage: { read_units: 1 } });
    }
    return reply(404, { error: 'ruta desconocida en el fake de records' });
  };
  return { transport, state };
}
