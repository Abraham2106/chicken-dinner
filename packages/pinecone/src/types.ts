// Tipos del dominio y constantes de la API de Pinecone. Fuentes oficiales:
//   https://docs.pinecone.io/reference/api/2026-07/control-plane/create_index
//   https://docs.pinecone.io/reference/api/2026-07/data-plane/upsert_documents
//   https://docs.pinecone.io/reference/api/2026-07/data-plane/search_documents
//   https://docs.pinecone.io/reference/api/2026-07/inference/generate-vectors
//   https://docs.pinecone.io/reference/api/2026-07/inference/rerank-results
//   https://docs.pinecone.io/guides/search/hybrid-search
//   https://docs.pinecone.io/guides/search/reciprocal-rank-fusion

export const API_VERSION = '2026-07';
export const PINECONE_CONTROL_BASE = 'https://api.pinecone.io';
export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export const DEFAULT_INDEX_NAME = 'chicken-dinner-memory';
export const DEFAULT_NAMESPACE = '__default__';
export const DEFAULT_TEXT_FIELD = 'content';
export const DEFAULT_DENSE_MODEL = 'llama-text-embed-v2';
export const DEFAULT_SPARSE_MODEL = 'pinecone-sparse-english-v0';
export const DEFAULT_RERANK_MODEL = 'bge-reranker-v2-m3';
export const DEFAULT_EMBED_MODEL = 'multilingual-e5-large';

// Un índice con embed/sparse_embed acepta como máximo 96 documentos por
// petición de upsert (documentación de upsert_documents).
export const MAX_EMBED_BATCH = 96;
export const DEFAULT_RRF_K = 60;

export const PROVENANCE_FIELDS = {
  file: 'prov_file',
  sha1: 'prov_sha1',
  runId: 'prov_run_id',
  model: 'prov_model',
  permission: 'prov_permission',
} as const;

export type Plane = 'control' | 'data' | 'inference';
export type AuthMode = 'token' | 'gateway';
export type SearchMode = 'dense' | 'sparse' | 'hybrid';

/** Tarjeta de procedencia. Ningún campo se rellena por defecto. */
export interface Provenance {
  readonly file: string;
  readonly sha1: string;
  readonly runId: string;
  readonly model: string;
  readonly permission: string;
}

/** Entrada de usuario: texto + procedencia + metadatos extra opcionales. */
export interface DocumentInput {
  readonly id: string;
  readonly text: string;
  readonly provenance: Provenance;
  readonly metadata?: Readonly<Record<string, string | number | boolean | readonly string[]>>;
}

/** Documento leído de Pinecone (texto, procedencia validada y metadatos). */
export interface StoredDocument {
  readonly id: string;
  readonly text: string;
  readonly provenance: Provenance;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface IndexSpec {
  readonly name: string;
  readonly textField?: string;
  readonly denseModel?: string;
  readonly sparseModel?: string;
  readonly cloud?: 'aws' | 'gcp' | 'azure';
  readonly region?: string;
}

export interface IndexInfo {
  readonly name: string;
  readonly host: string;
  readonly ready: boolean;
  readonly state: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface NamespaceSummary {
  readonly name: string;
  readonly recordCount: number;
}

export interface Usage {
  readonly readUnits: number | null;
  readonly egressBytes: number | null;
  readonly embedTokens: number | null;
  readonly rerankUnits: number | null;
  readonly totalTokens: number | null;
}

export interface Embedding {
  readonly vectorType: 'dense' | 'sparse';
  readonly values: readonly number[];
  readonly indices?: readonly number[];
  readonly tokens?: readonly string[];
}

export interface EmbeddingResult {
  readonly model: string;
  readonly vectorType: string;
  readonly vectors: readonly Embedding[];
  readonly usage: Usage;
}

export interface RankedDocument {
  readonly index: number;
  readonly score: number;
  readonly document: Readonly<Record<string, unknown>>;
}

export interface RerankResult {
  readonly model: string;
  readonly ranked: readonly RankedDocument[];
  readonly usage: Usage;
}

export interface SearchHit extends StoredDocument {
  /** Puntuación de ordenación final: RRF en modo híbrido, score del signal en modo simple. */
  readonly score: number;
  readonly signals: Readonly<{ dense: number | null; sparse: number | null }>;
  readonly ranks: Readonly<{ dense: number | null; sparse: number | null }>;
  /** Puntuación de relevancia del reranker, presente solo si se pidió rerank. */
  readonly relevanceScore: number | null;
}

export interface SearchResult {
  readonly namespace: string;
  readonly mode: SearchMode;
  readonly hits: readonly SearchHit[];
  readonly reranked: boolean;
  readonly usage: Readonly<{
    dense: Usage | null;
    sparse: Usage | null;
    rerank: Usage | null;
  }>;
}

export interface UpsertReport {
  readonly namespace: string;
  readonly upsertedCount: number;
  readonly batches: number;
  readonly usage: Usage;
}

export interface RerankOptions {
  readonly enabled?: boolean;
  readonly model?: string;
  readonly topN?: number;
}

export interface SearchOptions {
  readonly namespace?: string;
  readonly topK?: number;
  /** Profundidad de cada ranking antes de fusionar. Debe ser >= topK. */
  readonly fetchK?: number;
  readonly mode?: SearchMode;
  readonly filter?: Readonly<Record<string, unknown>>;
  readonly rerank?: RerankOptions;
  readonly rrfK?: number;
}

export interface EmbedOptions {
  readonly model?: string;
  readonly inputType?: 'query' | 'passage';
  readonly parameters?: Readonly<Record<string, string | number | boolean>>;
}
