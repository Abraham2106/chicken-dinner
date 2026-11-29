// Cliente mínimo de la API de *records* de Pinecone (versión 2025-04), con
// embedding integrado en el índice. Existe porque el conector Pinecone del
// gateway de Sprites acepta estas rutas y rechaza la API de documents 2026-07
// (comprobado en vivo el 29 nov 2026):
//   POST <conector>/indexes                                    → 422 (esquema 2026-07)
//   POST <conector>/indexes/create-for-model                   → 201
//   POST <conector>/indexes/<n>/records/namespaces/<ns>/upsert → 201 (NDJSON)
//   POST <conector>/indexes/<n>/records/namespaces/<ns>/search → 200
//   POST <conector>/indexes/<n>/namespaces/<ns>/documents/*    → 403
// Docs: https://docs.pinecone.io/reference/api/2025-04/control-plane/create_for_model
//       https://docs.pinecone.io/reference/api/2025-04/data-plane/upsert_records
//       https://docs.pinecone.io/reference/api/2025-04/data-plane/search_records

import { PineconeError, isPineconeError } from './errors.ts';
import { createApiCaller, type PineconeAuth } from './request.ts';
import type { HttpTransport } from './http.ts';
import { validateNamespace } from './schema.ts';

export const RECORDS_API_VERSION = '2025-04';
export const RECORDS_TEXT_FIELD = 'content';

export interface RecordsClientOptions {
  readonly auth: PineconeAuth;
  readonly indexName: string;
  readonly transport?: HttpTransport;
  readonly embedModel?: string;
  readonly cloud?: string;
  readonly region?: string;
  readonly readinessAttempts?: number;
  readonly readinessDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface RecordsIndex { readonly name: string; readonly host: string; readonly ready: boolean; readonly embedModel: string; readonly textField: string }
export interface RecordHit { readonly id: string; readonly score: number; readonly text: string | null }

export interface RecordsClient {
  ensureIndex(): Promise<RecordsIndex>;
  upsert(records: readonly { readonly id: string; readonly text: string }[], options: { readonly namespace: string }): Promise<{ readonly upsertedCount: number }>;
  search(text: string, options: { readonly namespace: string; readonly topK?: number }): Promise<{ readonly hits: readonly RecordHit[] }>;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new PineconeError('parse', `${label} no es un objeto`);
  return value as Record<string, unknown>;
}

export function parseRecordsIndex(raw: unknown): RecordsIndex {
  const root = record(raw, 'index');
  const status = record(root['status'], 'index.status');
  const embed = record(root['embed'], 'index.embed (el índice no tiene embedding integrado)');
  const fieldMap = record(embed['field_map'], 'index.embed.field_map');
  if (typeof root['name'] !== 'string' || typeof root['host'] !== 'string' || typeof status['ready'] !== 'boolean' ||
      typeof embed['model'] !== 'string' || typeof fieldMap['text'] !== 'string') {
    throw new PineconeError('parse', 'respuesta de índice incompleta');
  }
  return { name: root['name'], host: root['host'], ready: status['ready'], embedModel: embed['model'], textField: fieldMap['text'] };
}

export function parseSearchHits(raw: unknown): readonly RecordHit[] {
  const result = record(record(raw, 'search')['result'], 'search.result');
  const hits = result['hits'];
  if (!Array.isArray(hits)) throw new PineconeError('parse', 'search.result.hits no es una lista');
  return hits.map((item, index) => {
    const hit = record(item, `hit ${index}`);
    if (typeof hit['_id'] !== 'string' || typeof hit['_score'] !== 'number') throw new PineconeError('parse', `hit ${index} sin _id o _score`);
    const fields = hit['fields'];
    const text = typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>)[RECORDS_TEXT_FIELD] : undefined;
    return { id: hit['_id'], score: hit['_score'], text: typeof text === 'string' ? text : null };
  });
}

export function createRecordsClient(options: RecordsClientOptions): RecordsClient {
  const { indexName } = options;
  if (!/^[a-z0-9-]{1,45}$/.test(indexName)) throw new PineconeError('invalid_option', 'indexName inválido');
  const embedModel = options.embedModel ?? 'llama-text-embed-v2';
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const attempts = options.readinessAttempts ?? 30;
  const delayMs = options.readinessDelayMs ?? 2_000;
  const caller = createApiCaller({ auth: options.auth, transport: options.transport, apiVersion: RECORDS_API_VERSION, indexName });
  let ready: RecordsIndex | null = null;

  const describe = async () => parseRecordsIndex(await caller.json('control', `/indexes/${indexName}`));

  async function ensureIndex(): Promise<RecordsIndex> {
    if (ready !== null) return ready;
    let info: RecordsIndex;
    try {
      info = await describe();
    } catch (error) {
      if (!isPineconeError(error, 'not_found')) throw error;
      try {
        await caller.json('control', '/indexes/create-for-model', { body: {
          name: indexName, cloud: options.cloud ?? 'aws', region: options.region ?? 'us-east-1',
          embed: { model: embedModel, field_map: { text: RECORDS_TEXT_FIELD } },
        } });
      } catch (createError) {
        if (!isPineconeError(createError, 'already_exists')) throw createError;
      }
      info = await describe();
    }
    if (info.textField !== RECORDS_TEXT_FIELD || info.embedModel !== embedModel) {
      throw new PineconeError('schema_mismatch', `el índice ${indexName} usa ${info.embedModel} sobre "${info.textField}"; se esperaba ${embedModel} sobre "${RECORDS_TEXT_FIELD}"`);
    }
    for (let attempt = 0; !info.ready; attempt += 1) {
      if (attempt >= attempts) throw new PineconeError('timeout', `el índice ${indexName} no quedó listo`);
      await sleep(delayMs);
      info = await describe();
    }
    caller.setIndexHost(info.host, info.name);
    ready = info;
    return info;
  }

  return {
    ensureIndex,
    async upsert(records, { namespace }) {
      if (records.length === 0) return { upsertedCount: 0 };
      await ensureIndex();
      const ns = encodeURIComponent(validateNamespace(namespace));
      const body = records.map(({ id, text }) => {
        if (!id || !text) throw new PineconeError('invalid_input', 'cada record necesita id y texto');
        return JSON.stringify({ _id: id, [RECORDS_TEXT_FIELD]: text });
      }).join('\n') + '\n';
      await caller.request('data', `/records/namespaces/${ns}/upsert`, { method: 'POST', body, contentType: 'application/x-ndjson' });
      return { upsertedCount: records.length };
    },
    async search(text, { namespace, topK = 10 }) {
      if (!text.trim()) throw new PineconeError('invalid_input', 'texto de búsqueda vacío');
      await ensureIndex();
      const ns = encodeURIComponent(validateNamespace(namespace));
      const raw = await caller.json('data', `/records/namespaces/${ns}/search`, { body: { query: { inputs: { text }, top_k: topK } } });
      return { hits: parseSearchHits(raw) };
    },
  };
}
