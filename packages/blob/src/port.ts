// Puerto BlobStore: contrato hexagonal que implementan todos los adapters.
// Solo tipos, errores y helpers puros; sin I/O.

export type BlobBody = Uint8Array | string | ReadableStream<Uint8Array>;

export type BlobErrorCode =
  | 'not_found'
  | 'precondition_failed'
  | 'auth'
  | 'network'
  | 'invalid';

export class BlobError extends Error {
  readonly code: BlobErrorCode;
  readonly status: number | undefined;
  readonly cause: unknown;

  constructor(code: BlobErrorCode, message: string, options?: { status?: number; cause?: unknown }) {
    super(message);
    this.name = 'BlobError';
    this.code = code;
    this.status = options?.status;
    this.cause = options?.cause;
  }
}

export function isBlobError(value: unknown): value is BlobError {
  return value instanceof BlobError;
}

export interface BlobMeta {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly contentType: string | undefined;
  readonly metadata: Readonly<Record<string, string>>;
  readonly lastModified: Date;
}

export interface PutOptions {
  contentType?: string;
  metadata?: Record<string, string>;
  // Si se pasa, la escritura solo ocurre si el objeto actual tiene ese ETag.
  ifMatch?: string;
  // "*" exige que el objeto no exista; un ETag exige que no coincida.
  ifNoneMatch?: string;
}

export interface ByteRange {
  // Rango inclusivo de bytes, como HTTP: start..end.
  start: number;
  end?: number;
}

export interface GetOptions {
  range?: ByteRange;
  ifMatch?: string;
  ifNoneMatch?: string;
}

export interface GetResult {
  meta: BlobMeta;
  // Bytes realmente devueltos (ya recortados al rango pedido).
  contentLength: number;
  // Rango efectivo si se pidió uno.
  range: { start: number; end: number; total: number } | undefined;
}

export interface ListOptions {
  prefix?: string;
  delimiter?: string;
  limit?: number;
  cursor?: string;
}

export interface ListPage {
  objects: BlobMeta[];
  // Prefijos agrupados cuando hay delimitador (carpetas virtuales).
  prefixes: string[];
  nextCursor: string | undefined;
}

export interface SignOptions {
  expiresInSeconds: number;
  method?: 'GET' | 'PUT';
}

export interface BlobStore {
  readonly name: string;

  put(key: string, body: BlobBody, options?: PutOptions): Promise<BlobMeta>;
  get(key: string, options?: GetOptions): Promise<{ meta: BlobMeta; body: Uint8Array; range?: GetResult['range'] }>;
  getStream(key: string, options?: GetOptions): Promise<{ meta: BlobMeta; stream: ReadableStream<Uint8Array>; range?: GetResult['range'] }>;
  head(key: string): Promise<BlobMeta>;
  stat(key: string): Promise<BlobMeta>;
  exists(key: string): Promise<boolean>;
  delete(key: string, options?: { ifMatch?: string }): Promise<void>;
  list(options?: ListOptions): Promise<ListPage>;
  copy(from: string, to: string, options?: PutOptions & { ifMatch?: string }): Promise<BlobMeta>;
  // Opcional: solo los adapters con firma de URL lo implementan.
  signUrl?(key: string, options: SignOptions): Promise<string>;
}

export const MAX_KEY_BYTES = 1024;

// Valida una clave de objeto. Rechaza vacías, demasiado largas, con NUL o
// con segmentos "." / ".." (evita traversal en cualquier adapter).
export function assertValidKey(key: string): void {
  if (key.length === 0) throw new BlobError('invalid', 'key vacía');
  if (Buffer.byteLength(key, 'utf8') > MAX_KEY_BYTES) {
    throw new BlobError('invalid', `key mayor a ${MAX_KEY_BYTES} bytes`);
  }
  if (key.includes('\0')) throw new BlobError('invalid', 'key con byte NUL');
  if (key.startsWith('/')) throw new BlobError('invalid', 'key no puede empezar con "/"');
  for (const segment of key.split('/')) {
    if (segment === '.' || segment === '..') {
      throw new BlobError('invalid', 'key con segmento "." o ".."');
    }
  }
}

// Normaliza el cuerpo a bytes. Un stream se consume completo.
export async function bodyToBytes(body: BlobBody): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// Resuelve un rango HTTP contra un tamaño total. Devuelve null si el rango
// queda fuera del objeto (416).
export function resolveRange(
  range: ByteRange,
  total: number,
): { start: number; end: number; total: number } | null {
  if (!Number.isInteger(range.start) || range.start < 0) {
    throw new BlobError('invalid', 'range.start debe ser entero >= 0');
  }
  if (range.end !== undefined && (!Number.isInteger(range.end) || range.end < range.start)) {
    throw new BlobError('invalid', 'range.end debe ser entero >= range.start');
  }
  if (range.start >= total) return null;
  const end = range.end === undefined ? total - 1 : Math.min(range.end, total - 1);
  return { start: range.start, end, total };
}

// Evalúa precondiciones condicionales. Lanza precondition_failed si fallan.
// existing: meta actual o undefined si no existe el objeto.
export function checkPreconditions(
  existing: { etag: string } | undefined,
  cond: { ifMatch?: string | undefined; ifNoneMatch?: string | undefined },
): void {
  if (cond.ifMatch !== undefined) {
    if (existing === undefined || !etagMatches(existing.etag, cond.ifMatch)) {
      throw new BlobError('precondition_failed', 'ifMatch no coincide');
    }
  }
  if (cond.ifNoneMatch !== undefined) {
    if (cond.ifNoneMatch === '*') {
      if (existing !== undefined) throw new BlobError('precondition_failed', 'el objeto ya existe');
    } else if (existing !== undefined && etagMatches(existing.etag, cond.ifNoneMatch)) {
      throw new BlobError('precondition_failed', 'ifNoneMatch coincide');
    }
  }
}

// Compara ETags ignorando comillas y el prefijo W/. Acepta lista separada por comas y "*".
export function etagMatches(current: string, candidate: string): boolean {
  if (candidate.trim() === '*') return true;
  const norm = (value: string): string => value.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  const target = norm(current);
  return candidate.split(',').some((part) => norm(part) === target);
}

export function quoteEtag(hex: string): string {
  return `"${hex}"`;
}

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return 1000;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new BlobError('invalid', 'limit debe ser entero >= 1');
  }
  return Math.min(limit, 1000);
}
