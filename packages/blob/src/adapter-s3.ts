// Adapter S3-compatible (AWS S3, Tigris, Cloudflare R2) del puerto BlobStore.
// Referencias de la API:
//  - PutObject / GetObject / HeadObject / DeleteObject / CopyObject:
//    https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html (y hermanos)
//  - ListObjectsV2: https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html
//  - Firma: ./sigv4.ts (AWS Signature Version 4)
// Direccionamiento: "path" (endpoint/bucket/key) o "virtual" (bucket.endpoint/key).
// Sin SDK: todo sale de fetch inyectable (ver transport.ts).

import { createBlobStore, type BlobDriver, type RawCopyInput, type RawObject, type RawPutInput } from './core.ts';
import {
  BlobError,
  quoteEtag,
  type BlobMeta,
  type BlobStore,
  type ListPage,
  type SignOptions,
} from './port.ts';
import {
  presignUrl,
  signHeaderRequest,
  sha256Hex,
  uriEncode,
  EMPTY_SHA256,
  type AwsCredentials,
} from './sigv4.ts';
import { assertStatus, fetchTransport, header, textOf, type HttpResponse, type HttpTransport } from './transport.ts';
import { childText, childrenNamed, parseXml, type XmlElement } from './xml.ts';

export type S3Addressing = 'path' | 'virtual';

export interface S3AdapterOptions {
  // Endpoint base, p. ej. https://s3.us-east-1.amazonaws.com o https://fly.storage.tigris.dev
  endpoint: string;
  bucket: string;
  region: string;
  credentials: AwsCredentials;
  addressing?: S3Addressing;
  transport?: HttpTransport;
  name?: string;
  now?: () => Date;
}

const META_PREFIX = 'x-amz-meta-';

// Construye la URL de un objeto según el direccionamiento elegido.
export function objectUrl(endpoint: string, bucket: string, key: string, addressing: S3Addressing): URL {
  const base = new URL(endpoint);
  const encodedKey = key.split('/').map((seg) => uriEncode(seg, true)).join('/');
  if (addressing === 'virtual') {
    base.hostname = `${bucket}.${base.hostname}`;
    base.pathname = `/${encodedKey}`;
  } else {
    base.pathname = `/${uriEncode(bucket, true)}/${encodedKey}`;
  }
  base.search = '';
  return base;
}

function bucketUrl(endpoint: string, bucket: string, addressing: S3Addressing): URL {
  const base = new URL(endpoint);
  if (addressing === 'virtual') {
    base.hostname = `${bucket}.${base.hostname}`;
    base.pathname = '/';
  } else {
    base.pathname = `/${uriEncode(bucket, true)}`;
  }
  base.search = '';
  return base;
}

function s3ErrorMessage(body: Uint8Array): string {
  if (body.byteLength === 0) return '';
  try {
    const root = parseXml(textOf(body));
    const code = childText(root, 'Code') ?? '';
    const message = childText(root, 'Message') ?? '';
    return [code, message].filter((x) => x.length > 0).join(': ');
  } catch {
    return '';
  }
}

// Extrae metadata de usuario (x-amz-meta-*) de los headers de respuesta.
function userMetadata(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name.startsWith(META_PREFIX)) out[name.slice(META_PREFIX.length)] = value;
  }
  return out;
}

function etagFrom(headers: Record<string, string>): string {
  const raw = header(headers, 'etag');
  if (raw === undefined) throw new BlobError('network', 'respuesta sin ETag');
  return raw;
}

function parseLastModified(value: string | undefined, fallback: Date): Date {
  if (value === undefined) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function metaFromHeaders(key: string, headers: Record<string, string>, size: number, now: Date): BlobMeta {
  return {
    key,
    size,
    etag: etagFrom(headers),
    contentType: header(headers, 'content-type'),
    metadata: Object.freeze(userMetadata(headers)),
    lastModified: parseLastModified(header(headers, 'last-modified'), now),
  };
}

function conditionalHeaders(input: { ifMatch: string | undefined; ifNoneMatch: string | undefined }): Record<string, string> {
  const h: Record<string, string> = {};
  if (input.ifMatch !== undefined) h['if-match'] = input.ifMatch;
  if (input.ifNoneMatch !== undefined) h['if-none-match'] = input.ifNoneMatch;
  return h;
}

// Interpreta "bytes a-b/total" de Content-Range.
function totalFromContentRange(value: string | undefined): number | undefined {
  const m = value?.match(/\/(\d+)$/);
  return m ? Number(m[1]) : undefined;
}

function listObjectMeta(node: XmlElement): BlobMeta {
  const key = childText(node, 'Key') ?? '';
  const etag = childText(node, 'ETag') ?? '';
  return {
    key,
    size: Number(childText(node, 'Size') ?? '0'),
    etag: etag.startsWith('"') ? etag : quoteEtag(etag),
    contentType: undefined,
    metadata: Object.freeze({}),
    lastModified: parseLastModified(childText(node, 'LastModified'), new Date(0)),
  };
}

export function createS3Driver(options: S3AdapterOptions): BlobDriver {
  const transport = options.transport ?? fetchTransport;
  const addressing = options.addressing ?? 'path';
  const now = options.now ?? (() => new Date());
  const scope = { region: options.region, service: 's3' };
  const name = options.name ?? 's3';

  function signed(
    method: 'GET' | 'PUT' | 'HEAD' | 'DELETE' | 'POST',
    url: URL,
    headers: Record<string, string>,
    payload: Uint8Array | undefined,
  ) {
    const payloadHash = payload === undefined ? EMPTY_SHA256 : sha256Hex(payload);
    const sig = signHeaderRequest({
      method,
      url,
      headers,
      payloadHash,
      credentials: options.credentials,
      scope,
      date: now(),
    });
    // Host no se envía: fetch lo fija desde la URL y ya forma parte de la firma.
    const out: Record<string, string> = {
      ...headers,
      'x-amz-date': sig.amzDate,
      'x-amz-content-sha256': sig.payloadHash,
      authorization: sig.authorization,
    };
    if (sig.securityToken !== undefined) out['x-amz-security-token'] = sig.securityToken;
    return out;
  }

  async function send(
    method: 'GET' | 'PUT' | 'HEAD' | 'DELETE' | 'POST',
    url: URL,
    headers: Record<string, string>,
    body: Uint8Array | undefined,
  ): Promise<HttpResponse> {
    return transport({ method, url, headers: signed(method, url, headers, body), body });
  }

  async function headRaw(key: string): Promise<HttpResponse> {
    return send('HEAD', objectUrl(options.endpoint, options.bucket, key, addressing), {}, undefined);
  }

  return {
    name,

    async writeObject(input: RawPutInput): Promise<BlobMeta> {
      const headers: Record<string, string> = { ...conditionalHeaders(input) };
      if (input.contentType !== undefined) headers['content-type'] = input.contentType;
      for (const [k, v] of Object.entries(input.metadata)) headers[`${META_PREFIX}${k.toLowerCase()}`] = v;
      const url = objectUrl(options.endpoint, options.bucket, input.key, addressing);
      const res = assertStatus(
        await send('PUT', url, headers, input.bytes),
        [],
        `PutObject ${input.key}`,
        s3ErrorMessage,
      );
      return {
        key: input.key,
        size: input.bytes.byteLength,
        etag: etagFrom(res.headers),
        contentType: input.contentType,
        metadata: Object.freeze({ ...input.metadata }),
        lastModified: now(),
      };
    },

    async readObject(key, range): Promise<RawObject | undefined> {
      const headers: Record<string, string> = {};
      if (range !== undefined) headers.range = `bytes=${range.start}-${range.end}`;
      const url = objectUrl(options.endpoint, options.bucket, key, addressing);
      const res = await send('GET', url, headers, undefined);
      if (res.status === 404) return undefined;
      assertStatus(res, [206], `GetObject ${key}`, s3ErrorMessage);
      if (range === undefined) {
        return {
          meta: metaFromHeaders(key, res.headers, res.body.byteLength, now()),
          bytes: new Uint8Array(res.body),
        };
      }
      // Si el servidor ignora Range y responde 200 con el objeto completo, se recorta aquí.
      const total = totalFromContentRange(header(res.headers, 'content-range'))
        ?? Number(header(res.headers, 'content-length') ?? res.body.byteLength);
      const bytes = res.status === 206 ? new Uint8Array(res.body) : res.body.slice(range.start, range.end + 1);
      return { meta: metaFromHeaders(key, res.headers, total, now()), bytes: new Uint8Array(bytes) };
    },

    async headObject(key): Promise<BlobMeta | undefined> {
      const res = await headRaw(key);
      if (res.status === 404) return undefined;
      assertStatus(res, [], `HeadObject ${key}`, () => '');
      const size = Number(header(res.headers, 'content-length') ?? '0');
      return metaFromHeaders(key, res.headers, size, now());
    },

    async removeObject(key): Promise<boolean> {
      // DeleteObject responde 204 aunque no exista; se consulta antes para devolver si hubo borrado.
      const existing = await headRaw(key);
      if (existing.status === 404) return false;
      assertStatus(existing, [], `HeadObject ${key}`, () => '');
      assertStatus(
        await send('DELETE', objectUrl(options.endpoint, options.bucket, key, addressing), {}, undefined),
        [204],
        `DeleteObject ${key}`,
        s3ErrorMessage,
      );
      return true;
    },

    async listObjects({ prefix, delimiter, limit, cursor }): Promise<ListPage> {
      const url = bucketUrl(options.endpoint, options.bucket, addressing);
      url.searchParams.set('list-type', '2');
      url.searchParams.set('max-keys', String(limit));
      if (prefix.length > 0) url.searchParams.set('prefix', prefix);
      if (delimiter !== undefined) url.searchParams.set('delimiter', delimiter);
      if (cursor !== undefined) url.searchParams.set('continuation-token', cursor);
      const res = assertStatus(await send('GET', url, {}, undefined), [], 'ListObjectsV2', s3ErrorMessage);
      const root = parseXml(textOf(res.body));
      if (root.name !== 'ListBucketResult') throw new BlobError('network', 'respuesta de listado inesperada');
      const objects = childrenNamed(root, 'Contents').map(listObjectMeta);
      const prefixes = childrenNamed(root, 'CommonPrefixes')
        .map((node) => childText(node, 'Prefix') ?? '')
        .filter((p) => p.length > 0);
      const truncated = childText(root, 'IsTruncated') === 'true';
      const next = childText(root, 'NextContinuationToken');
      return { objects, prefixes, nextCursor: truncated ? next : undefined };
    },

    async copyObject(from: string, to: string, opts: RawCopyInput): Promise<BlobMeta> {
      const headers: Record<string, string> = {
        ...conditionalHeaders({ ifMatch: opts.ifMatch, ifNoneMatch: opts.ifNoneMatch }),
        'x-amz-copy-source': `/${uriEncode(options.bucket, true)}/${from.split('/').map((s) => uriEncode(s, true)).join('/')}`,
      };
      // Con metadata nueva hay que reemplazar (MetadataDirective=REPLACE) y reenviar el content-type.
      if (opts.metadata !== undefined || opts.contentType !== undefined) {
        headers['x-amz-metadata-directive'] = 'REPLACE';
        if (opts.contentType !== undefined) headers['content-type'] = opts.contentType;
        for (const [k, v] of Object.entries(opts.metadata ?? {})) headers[`${META_PREFIX}${k.toLowerCase()}`] = v;
      }
      const url = objectUrl(options.endpoint, options.bucket, to, addressing);
      const res = assertStatus(await send('PUT', url, headers, undefined), [], `CopyObject ${from} -> ${to}`, s3ErrorMessage);
      const root = parseXml(textOf(res.body));
      const etag = childText(root, 'ETag') ?? etagFrom(res.headers);
      const head = await this.headObject(to);
      if (head === undefined) throw new BlobError('network', `copia ${to} no visible tras CopyObject`);
      return { ...head, etag: etag.startsWith('"') ? etag : quoteEtag(etag) };
    },

    signObject(key: string, opts: SignOptions): Promise<string> {
      const url = objectUrl(options.endpoint, options.bucket, key, addressing);
      const signedUrl = presignUrl({
        method: opts.method ?? 'GET',
        url,
        credentials: options.credentials,
        scope,
        date: now(),
        expiresInSeconds: opts.expiresInSeconds,
      });
      return Promise.resolve(signedUrl.toString());
    },
  };
}

// Store S3-compatible sobre un bucket.
export function createS3BlobStore(options: S3AdapterOptions): BlobStore {
  return createBlobStore(createS3Driver(options));
}
