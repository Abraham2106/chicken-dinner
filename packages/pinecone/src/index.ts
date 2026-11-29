// API pública de @chicken-dinner/pinecone. Los servidores falsos y los relojes
// manuales están en "@chicken-dinner/pinecone/testing".

export {
  PINECONE_ERROR_CODES,
  PineconeError,
  apiErrorDetail,
  assertStatus,
  errorCodeForStatus,
  isPineconeError,
  redactSecrets,
  transportError,
  type ApiErrorDetail,
  type PineconeErrorCode,
  type PineconeErrorOptions,
} from './errors.ts';

export {
  API_VERSION,
  DEFAULT_DENSE_MODEL,
  DEFAULT_EMBED_MODEL,
  DEFAULT_INDEX_NAME,
  DEFAULT_NAMESPACE,
  DEFAULT_RERANK_MODEL,
  DEFAULT_RRF_K,
  DEFAULT_SPARSE_MODEL,
  DEFAULT_TEXT_FIELD,
  MAX_EMBED_BATCH,
  PINECONE_CONTROL_BASE,
  PROVENANCE_FIELDS,
  SPRITES_GATEWAY_BASE,
  type DocumentInput,
  type EmbedOptions,
  type Embedding,
  type EmbeddingResult,
  type IndexInfo,
  type IndexSpec,
  type NamespaceSummary,
  type Plane,
  type Provenance,
  type RankedDocument,
  type RerankOptions,
  type RerankResult,
  type SearchHit,
  type SearchMode,
  type SearchOptions,
  type SearchResult,
  type StoredDocument,
  type UpsertReport,
  type Usage,
} from './types.ts';

export { canonicalHeaders, fetchTransport, safeHost, type HttpMethod, type HttpRequest, type HttpResponse, type HttpTransport } from './http.ts';
export {
  buildUrl,
  createApiCaller,
  endpointFor,
  gatewayBase,
  normalizeBaseUrl,
  normalizeIndexHost,
  normalizePath,
  serializeBody,
  type ApiCaller,
  type CallerOptions,
  type Endpoint,
  type PineconeAuth,
  type RequestOptions,
} from './request.ts';

export {
  assertValidProvenance,
  assertValidSha1,
  permissionFilter,
  provenanceDocumentId,
  provenanceFromMetadata,
  provenanceToMetadata,
  sha1Hex,
  SHA1_PATTERN,
} from './provenance.ts';

export {
  assertSchemaCompatible,
  buildCreateIndexBody,
  normalizeIndexSpec,
  parseIndexInfo,
  parseIndexList,
  validateNamespace,
  type NormalizedIndexSpec,
} from './schema.ts';

export { rankPositions, rankedIds, reciprocalRankFusion } from './fusion.ts';
export { embedTexts, parseUsage, rerankDocuments, type EmbedRequest, type RerankRequest } from './inference.ts';
export { createPineconeClient, provenanceDocumentId as documentId, type PineconeClient, type PineconeClientOptions } from './client.ts';
export { createRecordsClient, parseRecordsIndex, parseSearchHits, RECORDS_API_VERSION, RECORDS_TEXT_FIELD, type RecordHit, type RecordsClient, type RecordsClientOptions, type RecordsIndex } from './records.ts';
