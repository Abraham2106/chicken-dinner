// Servidor S3 falso sobre node:http, con direccionamiento path-style.
// Verifica la firma SigV4 de cada petición recalculándola a partir de los headers
// realmente recibidos (solo los listados en SignedHeaders), como haría AWS.
// Soporta: PutObject, GetObject (Range), HeadObject, DeleteObject, ListObjectsV2
// (prefix, delimiter, max-keys, continuation-token), CopyObject y URLs prefirmadas.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { computeEtag } from '../../src/core.ts';
import { presignUrl, signHeaderRequest, type AwsCredentials } from '../../src/sigv4.ts';

interface StoredObject {
  bytes: Uint8Array;
  etag: string;
  contentType: string | undefined;
  metadata: Record<string, string>;
  lastModified: Date;
}

export interface FakeS3Options {
  bucket: string;
  credentials: AwsCredentials;
  region: string;
  // Cuenta de peticiones por método para verificar cuántas llamadas hace el adapter.
  onRequest?: (method: string, path: string) => void;
}

export interface FakeS3 {
  server: Server;
  endpoint: string;
  objects: Map<string, StoredObject>;
  requests: Array<{ method: string; path: string }>;
  close(): Promise<void>;
}

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function readBody(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new Uint8Array(Buffer.concat(chunks));
}

function send(res: ServerResponse, status: number, body: string | Uint8Array, headers: Record<string, string> = {}): void {
  res.writeHead(status, headers);
  res.end(body);
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  send(res, status, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${xmlEscape(message)}</Message></Error>`, {
    'content-type': 'application/xml',
  });
}

// Recalcula la firma del header Authorization con los headers firmados recibidos.
function verifyHeaderSignature(req: IncomingMessage, url: URL, creds: AwsCredentials, region: string): boolean {
  const auth = req.headers['authorization'];
  if (typeof auth !== 'string') return false;
  const signedList = /SignedHeaders=([^,]+)/.exec(auth)?.[1]?.split(';') ?? [];
  const amz = req.headers['x-amz-date'];
  if (typeof amz !== 'string') return false;
  const date = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
  const payloadHash = typeof req.headers['x-amz-content-sha256'] === 'string' ? req.headers['x-amz-content-sha256'] : '';
  const headers: Record<string, string> = {};
  for (const name of signedList) {
    if (name === 'host') continue;
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  const expected = signHeaderRequest({
    method: req.method ?? 'GET',
    url,
    headers,
    payloadHash,
    credentials: creds,
    scope: { region, service: 's3' },
    date,
  }).authorization;
  return expected === auth;
}

function verifyPresigned(url: URL, creds: AwsCredentials, region: string, method: string): boolean {
  const given = url.searchParams.get('X-Amz-Signature');
  const amz = url.searchParams.get('X-Amz-Date');
  const expires = url.searchParams.get('X-Amz-Expires');
  if (given === null || amz === null || expires === null) return false;
  const base = new URL(url.toString());
  base.search = '';
  const rebuilt = presignUrl({
    method: method as 'GET' | 'PUT',
    url: base,
    credentials: creds,
    scope: { region, service: 's3' },
    date: new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`),
    expiresInSeconds: Number(expires),
  });
  return rebuilt.searchParams.get('X-Amz-Signature') === given;
}

function parseRange(header: string, total: number): { start: number; end: number } | 'invalid' {
  const m = /^bytes=(\d+)-(\d*)$/.exec(header);
  if (!m) return 'invalid';
  const start = Number(m[1]);
  if (start >= total) return 'invalid';
  const end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1);
  return { start, end };
}

function metadataHeaders(obj: StoredObject): Record<string, string> {
  const h: Record<string, string> = {
    etag: obj.etag,
    'content-length': String(obj.bytes.byteLength),
    'last-modified': obj.lastModified.toUTCString(),
  };
  if (obj.contentType !== undefined) h['content-type'] = obj.contentType;
  for (const [k, v] of Object.entries(obj.metadata)) h[`x-amz-meta-${k}`] = v;
  return h;
}

export async function startFakeS3(options: FakeS3Options): Promise<FakeS3> {
  const objects = new Map<string, StoredObject>();
  const requests: Array<{ method: string; path: string }> = [];
  const creds = options.credentials;
  const { bucket, region } = options;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const method = req.method ?? 'GET';
    requests.push({ method, path: url.pathname + url.search });
    options.onRequest?.(method, url.pathname);

    const presignedAuth = url.searchParams.has('X-Amz-Signature');
    let authorized = false;
    try {
      authorized = presignedAuth
        ? verifyPresigned(url, creds, region, method)
        : verifyHeaderSignature(req, url, creds, region);
    } catch {
      authorized = false;
    }
    if (!authorized) return sendError(res, 403, 'SignatureDoesNotMatch', 'firma SigV4 inválida');

    const parts = url.pathname.split('/').filter((p) => p.length > 0).map(decodeURIComponent);
    if (parts[0] !== bucket) return sendError(res, 404, 'NoSuchBucket', 'bucket desconocido');
    const key = parts.slice(1).join('/');

    if (method === 'GET' && key === '' && url.searchParams.get('list-type') === '2') {
      return listV2(res, url);
    }
    if (key === '') return sendError(res, 400, 'InvalidRequest', 'clave vacía');

    if (method === 'HEAD') {
      const obj = objects.get(key);
      if (obj === undefined) return send(res, 404, '');
      return send(res, 200, '', metadataHeaders(obj));
    }

    if (method === 'GET') {
      const obj = objects.get(key);
      if (obj === undefined) return sendError(res, 404, 'NoSuchKey', 'The specified key does not exist.');
      const rangeHeader = req.headers['range'];
      if (typeof rangeHeader === 'string') {
        const r = parseRange(rangeHeader, obj.bytes.byteLength);
        if (r === 'invalid') return sendError(res, 416, 'InvalidRange', 'rango fuera del objeto');
        const slice = obj.bytes.slice(r.start, r.end + 1);
        return send(res, 206, slice, {
          ...metadataHeaders(obj),
          'content-length': String(slice.byteLength),
          'content-range': `bytes ${r.start}-${r.end}/${obj.bytes.byteLength}`,
        });
      }
      return send(res, 200, obj.bytes, metadataHeaders(obj));
    }

    if (method === 'DELETE') {
      objects.delete(key);
      return send(res, 204, '');
    }

    if (method === 'PUT') {
      const copySource = req.headers['x-amz-copy-source'];
      const existing = objects.get(key);
      const ifMatch = req.headers['if-match'];
      const ifNoneMatch = req.headers['if-none-match'];
      if (typeof ifMatch === 'string' && (existing === undefined || existing.etag !== ifMatch)) {
        return sendError(res, 412, 'PreconditionFailed', 'If-Match no coincide');
      }
      if (ifNoneMatch === '*' && existing !== undefined) {
        return sendError(res, 412, 'PreconditionFailed', 'el objeto ya existe');
      }
      if (typeof ifNoneMatch === 'string' && ifNoneMatch !== '*' && existing !== undefined && existing.etag === ifNoneMatch) {
        return sendError(res, 412, 'PreconditionFailed', 'If-None-Match coincide');
      }
      if (typeof copySource === 'string') {
        const srcParts = decodeURIComponent(copySource).split('/').filter((p) => p.length > 0);
        const src = objects.get(srcParts.slice(1).join('/'));
        if (src === undefined) return sendError(res, 404, 'NoSuchKey', 'origen inexistente');
        const replace = req.headers['x-amz-metadata-directive'] === 'REPLACE';
        const obj: StoredObject = {
          bytes: new Uint8Array(src.bytes),
          etag: src.etag,
          contentType: replace ? (req.headers['content-type'] as string | undefined) : src.contentType,
          metadata: replace ? collectMeta(req) : { ...src.metadata },
          lastModified: new Date(),
        };
        objects.set(key, obj);
        return send(res, 200, `<?xml version="1.0"?><CopyObjectResult><ETag>${obj.etag}</ETag></CopyObjectResult>`, {
          'content-type': 'application/xml',
        });
      }
      const body = await readBody(req);
      const obj: StoredObject = {
        bytes: body,
        etag: computeEtag(body),
        contentType: req.headers['content-type'],
        metadata: collectMeta(req),
        lastModified: new Date(),
      };
      objects.set(key, obj);
      return send(res, 200, '', { etag: obj.etag });
    }

    return sendError(res, 405, 'MethodNotAllowed', method);
  });

  function collectMeta(req: IncomingMessage): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (name.startsWith('x-amz-meta-') && typeof value === 'string') out[name.slice('x-amz-meta-'.length)] = value;
    }
    return out;
  }

  function listV2(res: ServerResponse, url: URL): void {
    const prefix = url.searchParams.get('prefix') ?? '';
    const delimiter = url.searchParams.get('delimiter');
    const maxKeys = Number(url.searchParams.get('max-keys') ?? '1000');
    const token = url.searchParams.get('continuation-token');
    const sorted = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const items = new Map<string, boolean>();
    for (const key of sorted) {
      const rest = key.slice(prefix.length);
      const at = delimiter ? rest.indexOf(delimiter) : -1;
      if (at >= 0) items.set(prefix + rest.slice(0, at + delimiter!.length), false);
      else items.set(key, true);
    }
    const ordered = [...items.keys()].sort();
    const start = token === null ? 0 : ordered.findIndex((k) => k > token);
    const from = start === -1 ? ordered.length : start;
    const page = ordered.slice(from, from + maxKeys);
    const truncated = from + maxKeys < ordered.length;
    let contents = '';
    let common = '';
    for (const item of page) {
      if (items.get(item)) {
        const obj = objects.get(item)!;
        contents += `<Contents><Key>${xmlEscape(item)}</Key><LastModified>${obj.lastModified.toISOString()}</LastModified>` +
          `<ETag>${xmlEscape(obj.etag)}</ETag><Size>${obj.bytes.byteLength}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
      } else {
        common += `<CommonPrefixes><Prefix>${xmlEscape(item)}</Prefix></CommonPrefixes>`;
      }
    }
    const body = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
      `<Name>${bucket}</Name><Prefix>${xmlEscape(prefix)}</Prefix><KeyCount>${page.length}</KeyCount>` +
      `<MaxKeys>${maxKeys}</MaxKeys><IsTruncated>${truncated}</IsTruncated>` +
      (truncated ? `<NextContinuationToken>${xmlEscape(page[page.length - 1]!)}</NextContinuationToken>` : '') +
      contents + common + `</ListBucketResult>`;
    send(res, 200, body, { 'content-type': 'application/xml' });
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor sin puerto');
  return {
    server,
    endpoint: `http://127.0.0.1:${address.port}`,
    objects,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
