// Fábrica compartida: cada adapter implementa un driver mínimo (bytes y metadata
// crudos) y createBlobStore deriva la API completa del puerto BlobStore. Así la
// validación de claves, precondiciones, rangos, streams y copy viven en un único sitio.

import { createHash } from 'node:crypto';
import {
  BlobError,
  assertValidKey,
  bodyToBytes,
  checkPreconditions,
  quoteEtag,
  resolveRange,
  clampLimit,
  type BlobBody,
  type BlobMeta,
  type BlobStore,
  type ByteRange,
  type GetOptions,
  type ListOptions,
  type ListPage,
  type PutOptions,
  type SignOptions,
} from './port.ts';

export interface RawObject {
  meta: BlobMeta;
  bytes: Uint8Array;
}

export interface RawPutInput {
  key: string;
  bytes: Uint8Array;
  contentType: string | undefined;
  metadata: Record<string, string>;
  // Condiciones ya validadas por el core; el driver puede reforzarlas en el backend.
  ifMatch: string | undefined;
  ifNoneMatch: string | undefined;
}

export interface BlobDriver {
  readonly name: string;
  // Escribe y devuelve la metadata final (incluye ETag y lastModified).
  writeObject(input: RawPutInput): Promise<BlobMeta>;
  // Lee el objeto completo o un rango ya resuelto por el core.
  readObject(key: string, range: { start: number; end: number } | undefined): Promise<RawObject | undefined>;
  headObject(key: string): Promise<BlobMeta | undefined>;
  removeObject(key: string): Promise<boolean>;
  listObjects(options: { prefix: string; delimiter: string | undefined; limit: number; cursor: string | undefined }): Promise<ListPage>;
  signObject?(key: string, options: SignOptions): Promise<string>;
  // Copia en el backend (p. ej. CopyObject de S3). Si falta, el core lee y reescribe.
  copyObject?(from: string, to: string, options: RawCopyInput): Promise<BlobMeta>;
}

export interface RawCopyInput {
  contentType: string | undefined;
  metadata: Record<string, string> | undefined;
  ifMatch: string | undefined;
  ifNoneMatch: string | undefined;
}

// ETag de contenido: SHA-256 truncado a 128 bits, entre comillas como HTTP.
export function computeEtag(bytes: Uint8Array): string {
  return quoteEtag(createHash('sha256').update(bytes).digest('hex').slice(0, 32));
}

function notFound(key: string): BlobError {
  return new BlobError('not_found', `objeto no encontrado: ${key}`);
}

export function createBlobStore(driver: BlobDriver): BlobStore {
  async function currentMeta(key: string): Promise<BlobMeta | undefined> {
    return driver.headObject(key);
  }

  async function fetchObject(key: string, options: GetOptions | undefined): Promise<{
    meta: BlobMeta;
    bytes: Uint8Array;
    range: { start: number; end: number; total: number } | undefined;
  }> {
    assertValidKey(key);
    const head = await currentMeta(key);
    if (head === undefined) throw notFound(key);
    checkPreconditions(head, options ?? {});
    let resolved: { start: number; end: number; total: number } | undefined;
    if (options?.range !== undefined) {
      const r = resolveRange(options.range, head.size);
      if (r === null) {
        throw new BlobError('invalid', `rango fuera del objeto (${head.size} bytes)`);
      }
      resolved = r;
    }
    const raw = await driver.readObject(key, resolved ? { start: resolved.start, end: resolved.end } : undefined);
    if (raw === undefined) throw notFound(key);
    return { meta: raw.meta, bytes: raw.bytes, range: resolved };
  }

  return {
    name: driver.name,

    async put(key: string, body: BlobBody, options?: PutOptions): Promise<BlobMeta> {
      assertValidKey(key);
      const bytes = await bodyToBytes(body);
      const existing = options?.ifMatch !== undefined || options?.ifNoneMatch !== undefined
        ? await currentMeta(key)
        : undefined;
      checkPreconditions(existing, options ?? {});
      return driver.writeObject({
        key,
        bytes,
        contentType: options?.contentType,
        metadata: { ...(options?.metadata ?? {}) },
        ifMatch: options?.ifMatch,
        ifNoneMatch: options?.ifNoneMatch,
      });
    },

    async get(key: string, options?: GetOptions) {
      const r = await fetchObject(key, options);
      return { meta: r.meta, body: r.bytes, range: r.range };
    },

    async getStream(key: string, options?: GetOptions) {
      const r = await fetchObject(key, options);
      const bytes = r.bytes;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          // Trozos de 64 KiB para no encolar un solo chunk enorme.
          const CHUNK = 64 * 1024;
          for (let offset = 0; offset < bytes.byteLength; offset += CHUNK) {
            controller.enqueue(bytes.subarray(offset, Math.min(offset + CHUNK, bytes.byteLength)));
          }
          controller.close();
        },
      });
      return { meta: r.meta, stream, range: r.range };
    },

    async head(key: string): Promise<BlobMeta> {
      assertValidKey(key);
      const meta = await currentMeta(key);
      if (meta === undefined) throw notFound(key);
      return meta;
    },

    async stat(key: string): Promise<BlobMeta> {
      return this.head(key);
    },

    async exists(key: string): Promise<boolean> {
      assertValidKey(key);
      return (await currentMeta(key)) !== undefined;
    },

    async delete(key: string, options?: { ifMatch?: string }): Promise<void> {
      assertValidKey(key);
      if (options?.ifMatch !== undefined) {
        checkPreconditions(await currentMeta(key), { ifMatch: options.ifMatch });
      }
      const removed = await driver.removeObject(key);
      if (!removed) throw notFound(key);
    },

    async list(options?: ListOptions): Promise<ListPage> {
      const prefix = options?.prefix ?? '';
      if (prefix.startsWith('/')) throw new BlobError('invalid', 'prefix no puede empezar con "/"');
      if (options?.delimiter !== undefined && options.delimiter.length === 0) {
        throw new BlobError('invalid', 'delimiter vacío');
      }
      return driver.listObjects({
        prefix,
        delimiter: options?.delimiter,
        limit: clampLimit(options?.limit),
        cursor: options?.cursor,
      });
    },

    async copy(from: string, to: string, options?: PutOptions & { ifMatch?: string }): Promise<BlobMeta> {
      assertValidKey(from);
      assertValidKey(to);
      const { ifMatch, ...putOpts } = options ?? {};
      if (driver.copyObject) {
        if (ifMatch !== undefined || putOpts.ifNoneMatch !== undefined) {
          checkPreconditions(await currentMeta(to), { ifMatch, ifNoneMatch: putOpts.ifNoneMatch });
        }
        return driver.copyObject(from, to, {
          contentType: putOpts.contentType,
          metadata: putOpts.metadata,
          ifMatch,
          ifNoneMatch: putOpts.ifNoneMatch,
        });
      }
      const source = await fetchObject(from, undefined);
      if (ifMatch !== undefined || putOpts.ifNoneMatch !== undefined) {
        checkPreconditions(await currentMeta(to), { ifMatch, ifNoneMatch: putOpts.ifNoneMatch });
      }
      return driver.writeObject({
        key: to,
        bytes: source.bytes,
        contentType: putOpts.contentType ?? source.meta.contentType,
        metadata: putOpts.metadata ?? { ...source.meta.metadata },
        ifMatch,
        ifNoneMatch: putOpts.ifNoneMatch,
      });
    },

    signUrl: driver.signObject
      ? async (key: string, opts: SignOptions): Promise<string> => {
          assertValidKey(key);
          if (!Number.isInteger(opts.expiresInSeconds) || opts.expiresInSeconds < 1) {
            throw new BlobError('invalid', 'expiresInSeconds debe ser entero >= 1');
          }
          return driver.signObject!(key, opts);
        }
      : undefined,
  };
}
