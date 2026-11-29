// Cliente de alto nivel: índice idempotente, namespaces, embeddings integrados,
// búsqueda híbrida con RRF, rerank y metadatos de procedencia. Toda respuesta se
// valida; un error de la API se lanza como PineconeError y nunca se disfraza de
// "no" ni de lista vacía.
//   https://docs.pinecone.io/reference/api/2026-07/control-plane/create_index
//   https://docs.pinecone.io/reference/api/2026-07/data-plane/upsert_documents
//   https://docs.pinecone.io/reference/api/2026-07/data-plane/search_documents
//   https://docs.pinecone.io/guides/search/hybrid-search
//   https://docs.pinecone.io/guides/search/reciprocal-rank-fusion

import { PineconeError, isPineconeError } from './errors.ts';
import { rankPositions, rankedIds, reciprocalRankFusion } from './fusion.ts';
import { embedTexts, parseUsage, rerankDocuments } from './inference.ts';
import { asArray, asFiniteNumber, asRecord, asString, optionalNumber, optionalString } from './parse.ts';
import { assertValidProvenance, provenanceDocumentId, provenanceFromMetadata, provenanceToMetadata } from './provenance.ts';
import { createApiCaller, type ApiCaller, type CallerOptions } from './request.ts';
import {
  assertSchemaCompatible,
  buildCreateIndexBody,
  normalizeIndexSpec,
  parseIndexInfo,
  parseIndexList,
  validateNamespace,
} from './schema.ts';
import {
  DEFAULT_DENSE_MODEL,
  DEFAULT_EMBED_MODEL,
  DEFAULT_INDEX_NAME,
  DEFAULT_NAMESPACE,
  DEFAULT_RERANK_MODEL,
  DEFAULT_RRF_K,
  DEFAULT_SPARSE_MODEL,
  DEFAULT_TEXT_FIELD,
  MAX_EMBED_BATCH,
  PROVENANCE_FIELDS,
  type DocumentInput,
  type EmbeddingResult,
  type IndexInfo,
  type IndexSpec,
  type NamespaceSummary,
  type SearchHit,
  type SearchMode,
  type SearchOptions,
  type SearchResult,
  type StoredDocument,
  type UpsertReport,
} from './types.ts';

export interface PineconeClientOptions extends CallerOptions {
  readonly indexName?: string;
  readonly defaultNamespace?: string;
  readonly denseModel?: string;
  readonly sparseModel?: string;
  readonly embedModel?: string;
  readonly rerankModel?: string;
  readonly readinessAttempts?: number;
  readonly readinessDelayMs?: number;
  readonly maxBatch?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface PineconeClient {
  readonly mode: 'token' | 'gateway';
  readonly apiVersion: string;
  readonly indexHost: string | null;
  listIndexes(): Promise<readonly IndexInfo[]>;
  describeIndex(name: string): Promise<IndexInfo>;
  ensureIndex(spec?: IndexSpec): Promise<IndexInfo>;
  deleteIndex(name: string): Promise<void>;
  useIndex(index: IndexInfo | string): Promise<IndexInfo>;
  upsert(documents: readonly DocumentInput[], options?: { namespace?: string }): Promise<UpsertReport>;
  search(query: string, options?: SearchOptions): Promise<SearchResult>;
  fetch(ids: readonly string[], options?: { namespace?: string }): Promise<readonly StoredDocument[]>;
  listNamespaces(options?: { prefix?: string; limit?: number }): Promise<readonly NamespaceSummary[]>;
  deleteNamespace(namespace: string): Promise<void>;
  embed(texts: readonly string[], options?: { model?: string; inputType?: 'query' | 'passage' }): Promise<EmbeddingResult>;
}

interface ParsedMatch {
  readonly id: string;
  readonly score: number | null;
  readonly fields: Readonly<Record<string, unknown>>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function namespacePath(namespace: string): string {
  return `/namespaces/${encodeURIComponent(validateNamespace(namespace))}`;
}

function includeFields(textField: string): readonly string[] {
  return [textField, ...Object.values(PROVENANCE_FIELDS)];
}

function emptyUsage() {
  return { readUnits: null, egressBytes: null, embedTokens: null, rerankUnits: null, totalTokens: null };
}

function parseMatches(raw: unknown, textField: string): readonly ParsedMatch[] {
  const root = asRecord(raw, 'search response');
  const matches = asArray(root['matches'], 'search.matches');
  return matches.map((item, index) => {
    const match = asRecord(item, `search.matches[${index}]`);
    const fields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(match)) fields[key] = value;
    const id = asString(fields['_id'], `search.matches[${index}]._id`);
    if (id === '' || id.length > 512) throw new PineconeError('parse', 'id de documento inválido');
    asString(fields[textField], `search.matches[${index}].${textField}`);
    provenanceFromMetadata(fields);
    return {
      id,
      score: optionalNumber(fields['_score'], `search.matches[${index}]._score`),
      fields,
    };
  });
}

function toHit(match: ParsedMatch, textField: string, rank: number): SearchHit {
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(match.fields)) {
    if (key === '_id' || key === '_score' || key === textField) continue;
    if (Object.values(PROVENANCE_FIELDS).includes(key as (typeof PROVENANCE_FIELDS)[keyof typeof PROVENANCE_FIELDS])) continue;
    metadata[key] = value;
  }
  const rankScore = 1 / (DEFAULT_RRF_K + rank);
  return {
    id: match.id,
    text: asString(match.fields[textField], 'documento sin texto'),
    provenance: provenanceFromMetadata(match.fields),
    metadata,
    score: match.score ?? rankScore,
    signals: { dense: match.score, sparse: null },
    ranks: { dense: rank, sparse: null },
    relevanceScore: null,
  };
}

function copyHit(hit: SearchHit, changes: Partial<SearchHit>): SearchHit {
  return { ...hit, ...changes };
}

export function createPineconeClient(options: PineconeClientOptions): PineconeClient {
  const caller: ApiCaller = createApiCaller(options);
  const sleep = options.sleep ?? defaultSleep;
  const maxBatch = options.maxBatch ?? MAX_EMBED_BATCH;
  const indexName = options.indexName ?? DEFAULT_INDEX_NAME;
  const textField = DEFAULT_TEXT_FIELD;
  const denseModel = options.denseModel ?? DEFAULT_DENSE_MODEL;
  const sparseModel = options.sparseModel ?? DEFAULT_SPARSE_MODEL;
  const defaultNamespace = options.defaultNamespace ?? DEFAULT_NAMESPACE;
  const rerankModel = options.rerankModel ?? DEFAULT_RERANK_MODEL;
  const embedModel = options.embedModel ?? DEFAULT_EMBED_MODEL;

  function specOf(override?: IndexSpec) {
    return normalizeIndexSpec(override ?? {
      name: indexName,
      textField,
      denseModel,
      sparseModel,
    });
  }

  async function describeIndex(name: string): Promise<IndexInfo> {
    if (name === '') throw new PineconeError('invalid_input', 'nombre de índice vacío');
    return parseIndexInfo(await caller.json('control', `/indexes/${encodeURIComponent(name)}`));
  }

  async function waitReady(name: string, info: IndexInfo): Promise<IndexInfo> {
    let current = info;
    const attempts = options.readinessAttempts ?? 20;
    if (!Number.isInteger(attempts) || attempts < 1) {
      throw new PineconeError('invalid_option', 'readinessAttempts debe ser >= 1');
    }
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (current.ready) return current;
      if (attempt === attempts - 1) break;
      await sleep(options.readinessDelayMs ?? 500);
      current = await describeIndex(name);
    }
    throw new PineconeError('index_not_ready', `el índice ${name} no quedó listo (estado ${current.state})`);
  }

  async function ensureIndex(spec?: IndexSpec): Promise<IndexInfo> {
    const wanted = specOf(spec);
    let info: IndexInfo;
    try {
      info = await describeIndex(wanted.name);
    } catch (error) {
      if (!isPineconeError(error, 'not_found')) throw error;
      let created: unknown;
      try {
        created = await caller.json('control', '/indexes', {
          method: 'POST',
          body: buildCreateIndexBody(wanted),
        });
      } catch (createError) {
        // Carrera: otro proceso creó el índice entre describe y create.
        if (!isPineconeError(createError, 'already_exists')) throw createError;
        info = await describeIndex(wanted.name);
        assertSchemaCompatible(info, wanted);
        const ready = await waitReady(wanted.name, info);
        caller.setIndexHost(ready.host, ready.name);
        return ready;
      }
      const createdInfo = parseIndexInfo(created);
      // La creación es asíncrona: el estado de readiness se consulta siempre
      // con describe_index, como indica la documentación oficial.
      info = await describeIndex(createdInfo.name);
    }
    assertSchemaCompatible(info, wanted);
    const ready = await waitReady(wanted.name, info);
    caller.setIndexHost(ready.host, ready.name);
    return ready;
  }

  function requireHost(): string {
    const host = caller.indexHost;
    if (host === null) throw new PineconeError('invalid_option', 'seleccione un índice con ensureIndex o useIndex');
    return host;
  }

  function documentsToWire(documents: readonly DocumentInput[]): readonly Record<string, unknown>[] {
    if (documents.length === 0) throw new PineconeError('invalid_input', 'no hay documentos para upsert');
    if (!Number.isInteger(maxBatch) || maxBatch < 1 || maxBatch > MAX_EMBED_BATCH) {
      throw new PineconeError('invalid_option', 'maxBatch debe estar entre 1 y 96');
    }
    const reserved = new Set<string>([textField, '_id', ...Object.values(PROVENANCE_FIELDS)]);
    return documents.map((document, index) => {
      if (typeof document.id !== 'string' || document.id === '' || document.id.length > 512) {
        throw new PineconeError('invalid_input', `id de documento inválido en posición ${index}`);
      }
      if (typeof document.text !== 'string' || document.text.trim() === '') {
        throw new PineconeError('invalid_input', `texto vacío en posición ${index}`);
      }
      assertValidProvenance(document.provenance);
      const wire: Record<string, unknown> = { _id: document.id, [textField]: document.text };
      for (const [key, value] of Object.entries(document.metadata ?? {})) {
        if (reserved.has(key) || key.startsWith('$')) {
          throw new PineconeError('invalid_input', `metadato reservado: ${key}`);
        }
        wire[key] = value;
      }
      // La procedencia se escribe al final: los metadatos no pueden sobrescribirla.
      Object.assign(wire, provenanceToMetadata(document.provenance));
      return wire;
    });
  }

  async function upsert(documents: readonly DocumentInput[], options: { namespace?: string } = {}): Promise<UpsertReport> {
    requireHost();
    const namespace = options.namespace ?? defaultNamespace;
    const wire = documentsToWire(documents);
    let upsertedCount = 0;
    let embedTokens = 0;
    let sawTokens = false;
    for (let offset = 0; offset < wire.length; offset += maxBatch) {
      const batch = wire.slice(offset, offset + maxBatch);
      const raw = await caller.json('data', `${namespacePath(namespace)}/documents/upsert`, {
        method: 'POST',
        body: { documents: batch },
      });
      const root = asRecord(raw, 'upsert response');
      const count = asFiniteNumber(root['upserted_count'], 'upsert.upserted_count');
      if (!Number.isInteger(count) || count < 0) throw new PineconeError('parse', 'upserted_count inválido');
      upsertedCount += count;
      const usage = parseUsage(root['usage'], 'upsert.usage');
      if (usage.embedTokens !== null) {
        sawTokens = true;
        embedTokens += usage.embedTokens;
      }
    }
    return {
      namespace,
      upsertedCount,
      batches: Math.ceil(wire.length / maxBatch),
      usage: sawTokens ? { ...emptyUsage(), embedTokens } : emptyUsage(),
    };
  }

  async function searchOnce(
    query: string,
    namespace: string,
    topK: number,
    type: 'embed' | 'sparse_embed',
    filter: Record<string, unknown> | undefined,
  ): Promise<{ root: Record<string, unknown>; parsed: readonly ParsedMatch[] }> {
    const raw = await caller.json('data', `${namespacePath(namespace)}/documents/search`, {
      method: 'POST',
      body: {
        top_k: topK,
        score_by: [{ type, field: textField, query }],
        include_fields: includeFields(textField),
        ...(filter === undefined ? {} : { filter }),
      },
    });
    const root = asRecord(raw, 'search response');
    optionalString(root['namespace'], 'search.namespace');
    return { root, parsed: parseMatches(raw, textField) };
  }

  async function search(query: string, options: SearchOptions = {}): Promise<SearchResult> {
    requireHost();
    if (typeof query !== 'string' || query.trim() === '') {
      throw new PineconeError('invalid_input', 'la consulta no puede estar vacía');
    }
    const namespace = options.namespace ?? defaultNamespace;
    validateNamespace(namespace);
    const topK = options.topK ?? 10;
    const fetchK = options.fetchK ?? topK;
    if (!Number.isInteger(topK) || topK < 1 || topK > 10000) {
      throw new PineconeError('invalid_input', 'topK debe estar entre 1 y 10000');
    }
    if (!Number.isInteger(fetchK) || fetchK < topK || fetchK > 10000) {
      throw new PineconeError('invalid_input', 'fetchK debe estar entre topK y 10000');
    }
    const mode: SearchMode = options.mode ?? 'hybrid';
    if (mode !== 'dense' && mode !== 'sparse' && mode !== 'hybrid') {
      throw new PineconeError('invalid_input', `modo de búsqueda desconocido: ${mode}`);
    }
    const rrfK = options.rrfK ?? DEFAULT_RRF_K;
    if (!Number.isFinite(rrfK) || rrfK <= 0) throw new PineconeError('invalid_input', 'rrfK debe ser positivo');
    const filter = options.filter === undefined ? undefined : asRecord(options.filter, 'filter');

    const denseType = mode === 'sparse' ? null : 'embed';
    const sparseType = mode === 'dense' ? null : 'sparse_embed';
    // Promise.all: si una señal falla, la búsqueda falla. Nunca se devuelve
    // el resultado de la otra señal como si fuera la respuesta completa.
    const [dense, sparse] = await Promise.all([
      denseType === null ? Promise.resolve(null) : searchOnce(query, namespace, fetchK, denseType, filter),
      sparseType === null ? Promise.resolve(null) : searchOnce(query, namespace, fetchK, sparseType, filter),
    ]);

    let hits: readonly SearchHit[];
    if (mode === 'hybrid') {
      if (dense === null || sparse === null) throw new PineconeError('parse', 'faltan señales en la búsqueda híbrida');
      const denseIds = dense.parsed.map((match) => match.id);
      const sparseIds = sparse.parsed.map((match) => match.id);
      const denseRanks = rankPositions(denseIds);
      const sparseRanks = rankPositions(sparseIds);
      const byId = new Map<string, ParsedMatch>();
      for (const match of dense.parsed) byId.set(match.id, match);
      for (const match of sparse.parsed) if (!byId.has(match.id)) byId.set(match.id, match);
      const fused = reciprocalRankFusion([denseIds, sparseIds], rrfK);
      hits = rankedIds(fused).map((id) => {
        const match = byId.get(id);
        if (match === undefined) throw new PineconeError('parse', 'id fusionado sin documento');
        const base = toHit(match, textField, denseRanks.get(id) ?? sparseRanks.get(id) ?? 1);
        return copyHit(base, {
          score: fused.get(id) ?? 0,
          signals: {
            dense: dense.parsed.find((item) => item.id === id)?.score ?? null,
            sparse: sparse.parsed.find((item) => item.id === id)?.score ?? null,
          },
          ranks: { dense: denseRanks.get(id) ?? null, sparse: sparseRanks.get(id) ?? null },
        });
      });
    } else {
      const single = dense ?? sparse;
      if (single === null) throw new PineconeError('parse', 'sin resultado de búsqueda');
      hits = single.parsed.map((match, index) => {
        const hit = toHit(match, textField, index + 1);
        return copyHit(hit, {
          signals: mode === 'dense' ? { dense: match.score, sparse: null } : { dense: null, sparse: match.score },
          ranks: mode === 'dense' ? { dense: index + 1, sparse: null } : { dense: null, sparse: index + 1 },
        });
      });
    }

    const rerankOption = options.rerank;
    let reranked = false;
    let rerankUsage = null;
    if (rerankOption !== undefined && rerankOption.enabled !== false) {
      const candidates = hits.slice(0, rerankOption.topN ?? topK);
      if (candidates.length > 0) {
        const documents = candidates.map((hit) => ({
          id: hit.id,
          text: hit.text,
          ...provenanceToMetadata(hit.provenance),
        }));
        const result = await rerankDocuments(caller, {
          model: rerankOption.model ?? rerankModel,
          query,
          documents,
          ...(rerankOption.topN === undefined ? {} : { topN: rerankOption.topN }),
          rankFields: ['text'],
        });
        const seen = new Set<number>();
        hits = result.ranked.map((ranked) => {
          const original = candidates[ranked.index];
          if (original === undefined) throw new PineconeError('parse', 'rerank devolvió un índice sin documento');
          if (seen.has(ranked.index)) throw new PineconeError('parse', 'rerank devolvió un índice duplicado');
          seen.add(ranked.index);
          return copyHit(original, { relevanceScore: ranked.score });
        });
        reranked = true;
        rerankUsage = result.usage;
      }
    }

    const usageOf = (value: { root: Record<string, unknown> } | null) =>
      value === null ? null : parseUsage(value.root['usage'], 'search.usage');

    return {
      namespace,
      mode,
      hits: hits.slice(0, topK),
      reranked,
      usage: { dense: usageOf(dense), sparse: usageOf(sparse), rerank: rerankUsage },
    };
  }

  async function fetch(ids: readonly string[], options: { namespace?: string } = {}): Promise<readonly StoredDocument[]> {
    requireHost();
    if (ids.length === 0) throw new PineconeError('invalid_input', 'ids vacío');
    if (ids.some((id) => typeof id !== 'string' || id === '')) {
      throw new PineconeError('invalid_input', 'id inválido en fetch');
    }
    const namespace = options.namespace ?? defaultNamespace;
    const raw = await caller.json('data', `${namespacePath(namespace)}/documents/fetch`, {
      method: 'POST',
      body: { ids, include_fields: includeFields(textField) },
    });
    const root = asRecord(raw, 'fetch response');
    const documents = asRecord(root['documents'], 'fetch.documents');
    return Object.entries(documents).map(([id, value], index) => {
      const fields = asRecord(value, `fetch.documents[${index}]`);
      fields['_id'] ??= id;
      return {
        id: asString(fields['_id'], 'fetch id'),
        text: asString(fields[textField], 'fetch texto'),
        provenance: provenanceFromMetadata(fields),
        metadata: Object.fromEntries(Object.entries(fields).filter(([key]) =>
          key !== '_id' && key !== textField && !Object.values(PROVENANCE_FIELDS).includes(key as (typeof PROVENANCE_FIELDS)[keyof typeof PROVENANCE_FIELDS]))),
      };
    });
  }

  async function listNamespaces(options: { prefix?: string; limit?: number } = {}): Promise<readonly NamespaceSummary[]> {
    requireHost();
    if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100)) {
      throw new PineconeError('invalid_input', 'limit de namespaces debe estar entre 1 y 100');
    }
    const summaries: NamespaceSummary[] = [];
    let token: string | null = null;
    for (let page = 0; page < 100; page += 1) {
      const raw = await caller.json('data', '/namespaces', {
        query: {
          ...(options.prefix === undefined ? {} : { prefix: options.prefix }),
          ...(options.limit === undefined ? {} : { limit: options.limit }),
          ...(token === null ? {} : { paginationToken: token }),
        },
      });
      const root = asRecord(raw, 'namespaces response');
      const rows = asArray(root['namespaces'], 'namespaces');
      for (const [index, row] of rows.entries()) {
        const entry = asRecord(row, `namespaces[${index}]`);
        const count = asFiniteNumber(Number(asString(entry['record_count'], 'record_count')), 'record_count');
        if (!Number.isSafeInteger(count) || count < 0) throw new PineconeError('parse', 'record_count inválido');
        summaries.push({ name: asString(entry['name'], 'namespace.name'), recordCount: count });
      }
      token = root['pagination'] === undefined || root['pagination'] === null
        ? null
        : optionalString(asRecord(root['pagination'], 'pagination')['next'], 'pagination.next');
      if (token === null) return summaries;
    }
    throw new PineconeError('parse', 'demasiadas páginas de namespaces');
  }

  async function deleteNamespace(namespace: string): Promise<void> {
    requireHost();
    await caller.request('data', namespacePath(namespace), { method: 'DELETE' });
  }

  async function embed(texts: readonly string[], options: { model?: string; inputType?: 'query' | 'passage' } = {}): Promise<EmbeddingResult> {
    if (texts.some((text) => typeof text !== 'string')) throw new PineconeError('invalid_input', 'texto inválido en embed');
    return embedTexts(caller, {
      model: options.model ?? embedModel,
      inputs: texts,
      parameters: { input_type: options.inputType ?? 'passage', truncate: 'END' },
    });
  }

  return {
    mode: caller.mode,
    apiVersion: caller.apiVersion,
    get indexHost(): string | null { return caller.indexHost; },
    listIndexes: async () => parseIndexList(await caller.json('control', '/indexes')),
    describeIndex,
    ensureIndex,
    deleteIndex: async (name: string) => {
      if (name === '') throw new PineconeError('invalid_input', 'nombre de índice vacío');
      await caller.request('control', `/indexes/${encodeURIComponent(name)}`, { method: 'DELETE' });
    },
    useIndex: async (target: IndexInfo | string) => {
      const info = typeof target === 'string' ? await describeIndex(target) : target;
      assertSchemaCompatible(info, specOf());
      caller.setIndexHost(info.host, info.name);
      return info;
    },
    upsert,
    search,
    fetch,
    listNamespaces,
    deleteNamespace,
    embed,
  };
}

/** Ayuda para construir un id determinista sin importar node:crypto en el llamador. */
export { provenanceDocumentId };
