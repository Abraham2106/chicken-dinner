// Inference API del proveedor: /embed y /rerank (embeddings integrados y
// reranking hosted). Las respuestas se validan campo por campo: si el servidor
// devuelve menos embeddings que entradas, es un error de parse, no un "no".
//   https://docs.pinecone.io/reference/api/2026-07/inference/generate-vectors
//   https://docs.pinecone.io/reference/api/2026-07/inference/rerank-results

import { PineconeError } from './errors.ts';
import { asArray, asFiniteNumber, asRecord, asString, finiteNumberArray, optionalNumber } from './parse.ts';
import type { ApiCaller } from './request.ts';
import type { Embedding, EmbeddingResult, RankedDocument, RerankResult, Usage } from './types.ts';

export function parseUsage(value: unknown, context: string): Usage {
  if (value === undefined || value === null) {
    return { readUnits: null, egressBytes: null, embedTokens: null, rerankUnits: null, totalTokens: null };
  }
  const root = asRecord(value, context);
  return {
    readUnits: optionalNumber(root['read_units'], `${context}.read_units`),
    egressBytes: optionalNumber(root['egress_bytes'], `${context}.egress_bytes`),
    embedTokens: optionalNumber(root['embed_total_tokens'], `${context}.embed_total_tokens`),
    rerankUnits: optionalNumber(root['rerank_units'], `${context}.rerank_units`),
    totalTokens: optionalNumber(root['total_tokens'], `${context}.total_tokens`),
  };
}

export interface EmbedRequest {
  readonly model: string;
  readonly inputs: readonly string[];
  readonly parameters?: Readonly<Record<string, string | number | boolean>>;
}

function parseEmbedding(raw: unknown, index: number): Embedding {
  const root = asRecord(raw, `data[${index}]`);
  const kind = asString(root['vector_type'], `data[${index}].vector_type`);
  if (kind === 'dense') {
    return { vectorType: 'dense', values: finiteNumberArray(root['values'], `data[${index}].values`) };
  }
  if (kind === 'sparse') {
    const indices = finiteNumberArray(root['sparse_indices'], `data[${index}].sparse_indices`);
    if (indices.some((value) => !Number.isInteger(value) || value < 0)) {
      throw new PineconeError('parse', `índices sparse inválidos en data[${index}]`);
    }
    const values = finiteNumberArray(root['sparse_values'], `data[${index}].sparse_values`);
    if (indices.length !== values.length) {
      throw new PineconeError('parse', `índices y valores sparse de distinta longitud en data[${index}]`);
    }
    const tokens = root['sparse_tokens'];
    return {
      vectorType: 'sparse',
      values,
      indices,
      ...(tokens === undefined ? {} : { tokens: asArray(tokens, 'sparse_tokens').map((t, i) => asString(t, `sparse_tokens[${i}]`)) }),
    };
  }
  throw new PineconeError('parse', `vector_type desconocido: ${kind}`);
}

export async function embedTexts(caller: ApiCaller, request: EmbedRequest): Promise<EmbeddingResult> {
  if (request.model === '' || request.inputs.length === 0) {
    throw new PineconeError('invalid_input', 'model e inputs son obligatorios');
  }
  if (request.inputs.some((text) => text.trim() === '')) {
    throw new PineconeError('invalid_input', 'ningún input puede estar vacío');
  }
  const raw = await caller.json<unknown>('inference', '/embed', {
    body: {
      model: request.model,
      inputs: request.inputs.map((text) => ({ text })),
      ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
    },
  });
  const root = asRecord(raw, 'embed response');
  const data = asArray(root['data'], 'embed.data');
  if (data.length !== request.inputs.length) {
    throw new PineconeError('parse', 'el número de embeddings no coincide con el de inputs');
  }
  return {
    model: asString(root['model'], 'embed.model'),
    vectorType: asString(root['vector_type'], 'embed.vector_type'),
    vectors: data.map((item, index) => parseEmbedding(item, index)),
    usage: parseUsage(root['usage'], 'embed.usage'),
  };
}

export interface RerankRequest {
  readonly model: string;
  readonly query: string;
  readonly documents: readonly Readonly<Record<string, unknown>>[];
  readonly topN?: number;
  readonly rankFields?: readonly string[];
}

export async function rerankDocuments(caller: ApiCaller, request: RerankRequest): Promise<RerankResult> {
  if (request.model === '' || request.query.trim() === '' || request.documents.length === 0) {
    throw new PineconeError('invalid_input', 'model, query y documents son obligatorios');
  }
  const raw = await caller.json<unknown>('inference', '/rerank', {
    body: {
      model: request.model,
      query: request.query,
      documents: request.documents,
      return_documents: true,
      ...(request.topN === undefined ? {} : { top_n: request.topN }),
      ...(request.rankFields === undefined ? {} : { rank_fields: request.rankFields }),
    },
  });
  const root = asRecord(raw, 'rerank response');
  const data = asArray(root['data'], 'rerank.data');
  if (data.length === 0) {
    throw new PineconeError('parse', 'rerank devolvió cero resultados para documentos no vacíos');
  }
  const ranked: RankedDocument[] = data.map((item, position) => {
    const entry = asRecord(item, `rerank.data[${position}]`);
    const index = asFiniteNumber(entry['index'], `rerank.data[${position}].index`);
    if (!Number.isInteger(index) || index < 0 || index >= request.documents.length) {
      throw new PineconeError('parse', `índice de rerank fuera de rango en posición ${position}`);
    }
    const score = asFiniteNumber(entry['score'], `rerank.data[${position}].score`);
    const fallback = request.documents[index] ?? {};
    const document = entry['document'] === undefined
      ? fallback
      : asRecord(entry['document'], `rerank.data[${position}].document`);
    return { index, score, document };
  });
  return {
    model: asString(root['model'], 'rerank.model'),
    ranked,
    usage: parseUsage(root['usage'], 'rerank.usage'),
  };
}
