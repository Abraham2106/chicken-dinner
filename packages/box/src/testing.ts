// Servidor falso de Box (node:http) y transportes de prueba. No hace red real:
// solo escucha en 127.0.0.1 y reproduce lo documentado en https://developer.box.com/reference/
// y en https://developer.box.com/reference/post-files-content/
// Las peticiones se registran sin credenciales: nunca se guarda ni se imprime un token.

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createBoxClient } from './client.ts';
import { bytesOf, textOf, type BoxAuth, type HttpTransport } from './transport.ts';
import type { BoxClient } from './types.ts';

export interface FakeUpload {
  readonly partNames: readonly string[];
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly bytes: Uint8Array;
  readonly path: string;
}

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly hasAuthorization: boolean;
}

export interface FakeError {
  readonly pathIncludes: string;
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export interface FakeBoxState {
  requests: FakeRequest[];
  uploads: FakeUpload[];
  error: FakeError | null;
}

export interface FakeBoxServer {
  readonly baseUrl: string;
  readonly state: FakeBoxState;
  close(): Promise<void>;
}

interface FakeEntry {
  readonly id: string;
  readonly name: string;
  readonly parentId: string;
  readonly type: 'file' | 'folder' | 'web_link';
}

interface FakeFile extends FakeEntry {
  readonly size: number;
  readonly sha1: string;
  readonly etag: string;
  readonly createdAt: string;
  readonly modifiedAt: string;
  readonly contentCreatedAt: string;
  readonly contentModifiedAt: string;
  readonly versionNumber: number;
  readonly bytes: Uint8Array;
}

const T0 = '2020-01-02T03:04:05Z';
const T1 = '2021-06-07T08:09:10Z';

const FOLDERS: readonly FakeEntry[] = [
  { id: '0', name: 'root', parentId: '', type: 'folder' },
  { id: 'f1', name: 'docs', parentId: '0', type: 'folder' },
  { id: 'f2', name: '2023', parentId: 'f1', type: 'folder' },
];

const file = (
  id: string,
  name: string,
  parentId: string,
  payload: string,
  sha1: string,
): FakeFile => ({
  id,
  name,
  parentId,
  type: 'file',
  size: bytesOf(payload).byteLength,
  sha1,
  etag: `etag-${id}`,
  createdAt: T0,
  modifiedAt: T1,
  contentCreatedAt: T0,
  contentModifiedAt: T1,
  versionNumber: 1,
  bytes: bytesOf(payload),
});

const FILES: readonly FakeFile[] = [
  file('file-root', 'readme.txt', '0', 'root content', '1111111111111111111111111111111111111111'),
  file('file-1', 'notes.txt', 'f1', 'notes content', '2222222222222222222222222222222222222222'),
  file('file-2', 'old.txt', 'f2', 'old content', '3333333333333333333333333333333333333333'),
];

const LINKS: readonly FakeEntry[] = [
  { id: 'link-1', name: 'fly.io', parentId: '0', type: 'web_link' },
];

const VERSIONS: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  'file-1': [
    {
      id: 'v2', type: 'file_version', sha1: '4444444444444444444444444444444444444444',
      name: 'notes.txt', size: 13, created_at: T1, modified_at: T1,
      uploader_display_name: 'Ana', version_number: '2',
    },
    {
      id: 'v1', type: 'file_version', sha1: '2222222222222222222222222222222222222222',
      name: 'notes.txt', size: 13, created_at: T0, modified_at: T0,
      uploader_display_name: 'Ana', version_number: '1',
    },
  ],
};

const METADATA: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  'file-1': [{ $scope: 'global', $template: 'properties', $version: 1, title: 'Notas', year: '2023' }],
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, {
    type: 'error',
    status,
    code,
    message,
    request_id: 'req-fake',
    help_url: 'https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors/',
  });
}

async function readBody(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return new Uint8Array(Buffer.concat(chunks));
}

function parseMultipart(body: Uint8Array, contentType: string): {
  partNames: readonly string[];
  attributes: Record<string, unknown>;
  bytes: Uint8Array;
} {
  const boundary = /boundary=(.+)/i.exec(contentType)?.[1]?.replace(/^"|"$/g, '') ?? '';
  const buffer = Buffer.from(body);
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: Array<{ name: string; data: Buffer }> = [];
  let cursor = 0;
  while (cursor < buffer.length) {
    const start = buffer.indexOf(delimiter, cursor);
    if (start < 0) break;
    const after = start + delimiter.length;
    if (buffer.subarray(after, after + 2).toString('latin1') === '--') break;
    const headerEnd = buffer.indexOf('\r\n\r\n', after);
    if (headerEnd < 0) break;
    const headers = buffer.subarray(after, headerEnd).toString('latin1');
    const name = /name="([^"]+)"/i.exec(headers)?.[1] ?? '';
    const dataStart = headerEnd + 4;
    const end = buffer.indexOf(delimiter, dataStart);
    const dataEnd = end < 0 ? buffer.length : end - 2;
    parts.push({ name, data: buffer.subarray(dataStart, dataEnd) });
    cursor = end < 0 ? buffer.length : end;
  }
  const attributesPart = parts.find((part) => part.name === 'attributes');
  const filePart = parts.find((part) => part.name === 'file');
  if (attributesPart === undefined || filePart === undefined) throw new Error('multipart incompleto');
  return {
    partNames: parts.map((part) => part.name),
    attributes: JSON.parse(attributesPart.data.toString('utf8')) as Record<string, unknown>,
    bytes: new Uint8Array(filePart.data),
  };
}

function childrenOf(folderId: string): readonly FakeEntry[] {
  return [...FOLDERS, ...FILES, ...LINKS].filter((entry) => entry.parentId === folderId);
}

function fileMini(entry: FakeFile): Record<string, unknown> {
  return {
    type: 'file', id: entry.id, name: entry.name, size: entry.size, sha1: entry.sha1,
    etag: entry.etag, created_at: entry.createdAt, modified_at: entry.modifiedAt,
    content_created_at: entry.contentCreatedAt, content_modified_at: entry.contentModifiedAt,
    version_number: entry.versionNumber,
    parent: { id: entry.parentId, type: 'folder' },
  };
}

function itemMini(entry: FakeEntry): Record<string, unknown> {
  if (entry.type === 'file') return fileMini(entry as FakeFile);
  return {
    type: entry.type, id: entry.id, name: entry.name, etag: `etag-${entry.id}`,
    created_at: T0, modified_at: T1,
  };
}

async function handle(req: IncomingMessage, res: ServerResponse, state: FakeBoxState, url: URL): Promise<void> {
  const pathname = url.pathname;
  const method = req.method ?? 'GET';
  const isGateway = pathname.includes('/gateway/box/');
  const hasAuthorization = typeof req.headers['authorization'] === 'string';
  state.requests.push({ method, path: pathname, hasAuthorization });

  if (isGateway ? hasAuthorization : !hasAuthorization) {
    sendError(res, 401, 'unauthorized', 'autenticación incorrecta para el modo seleccionado');
    return;
  }
  if (state.error !== null && pathname.includes(state.error.pathIncludes)) {
    sendError(res, state.error.status, state.error.code, state.error.message);
    return;
  }

  const body = await readBody(req);

  let match = /\/2\.0\/folders\/([^/]+)\/items\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    const folderId = match[1]!;
    const all = childrenOf(folderId);
    const start = Number(url.searchParams.get('marker') ?? '0');
    const limit = Number(url.searchParams.get('limit') ?? '100');
    const page = all.slice(start, start + limit).map(itemMini);
    sendJson(res, 200, {
      entries: page,
      limit,
      offset: start,
      total_count: all.length,
      next_marker: start + limit < all.length ? String(start + limit) : null,
    });
    return;
  }

  match = /\/2\.0\/files\/([^/]+)\/versions\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    const id = match[1]!;
    const entries = VERSIONS[id] ?? [];
    const limit = Number(url.searchParams.get('limit') ?? '100');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    sendJson(res, 200, {
      entries: entries.slice(offset, offset + limit),
      total_count: entries.length,
      limit,
      offset,
    });
    return;
  }

  match = /\/2\.0\/files\/([^/]+)\/metadata\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    const id = match[1]!;
    const scope = decodeURIComponent(match[2]!);
    const template = decodeURIComponent(match[3]!);
    const instance = (METADATA[id] ?? []).find(
      (raw) => raw['$scope'] === scope && raw['$template'] === template,
    );
    if (instance === undefined) {
      sendError(res, 404, 'instance_not_found', 'Metadata instance does not exist');
      return;
    }
    sendJson(res, 201, instance);
    return;
  }

  match = /\/2\.0\/files\/([^/]+)\/metadata\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    sendJson(res, 200, { entries: METADATA[match[1]!] ?? [], limit: 100 });
    return;
  }

  match = /\/2\.0\/files\/([^/]+)\/content\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    const entry = FILES.find((candidate) => candidate.id === match![1]);
    if (entry === undefined) {
      sendError(res, 404, 'not_found', 'File not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(Buffer.from(entry.bytes));
    return;
  }

  match = /\/2\.0\/search\/?$/.exec(pathname);
  if (match !== null && method === 'GET') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase();
    const ancestors = (url.searchParams.get('ancestor_folder_ids') ?? '').split(',').filter(Boolean);
    const wantedType = url.searchParams.get('type');
    const matches = [...FILES, ...FOLDERS.filter((folder) => folder.id !== '0')].filter(
      (entry) => entry.name.toLowerCase().includes(query)
        && (ancestors.length === 0 || ancestors.includes(entry.parentId))
        && (wantedType === null || entry.type === wantedType),
    );
    const limit = Number(url.searchParams.get('limit') ?? '30');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    sendJson(res, 200, {
      entries: matches.slice(offset, offset + limit).map((entry) => ({
        ...itemMini(entry),
        path_collection: {
          entries: [{ id: entry.parentId, name: entry.parentId === '0' ? 'root' : 'docs', type: 'folder' }],
        },
      })),
      total_count: matches.length,
      limit,
      offset,
      type: 'search_results_items',
    });
    return;
  }

  // Directo: upload.box.com/api/2.0. Gateway de Sprites: <conector>/upload.
  match = /(?:\/api\/2\.0|\/gateway\/box\/[^/]+\/upload)\/files\/content\/?$/.exec(pathname);
  if (match !== null && method === 'POST') {
    let parsed: ReturnType<typeof parseMultipart>;
    try {
      parsed = parseMultipart(body, String(req.headers['content-type'] ?? ''));
    } catch {
      sendError(res, 400, 'bad_request', 'multipart inválido');
      return;
    }
    state.uploads.push({ partNames: parsed.partNames, attributes: parsed.attributes, bytes: parsed.bytes, path: pathname });
    const name = String(parsed.attributes['name'] ?? '');
    const parent = parsed.attributes['parent'];
    const parentId = parent !== null && typeof parent === 'object' && 'id' in parent
      ? String((parent as { id: unknown })['id'])
      : '';
    if (FILES.some((candidate) => candidate.name === name && candidate.parentId === parentId)) {
      sendError(res, 409, 'item_name_in_use', 'Item with the same name already exists');
      return;
    }
    const sha1 = createHash('sha1').update(parsed.bytes).digest('hex');
    sendJson(res, 201, {
      total_count: 1,
      entries: [{
        type: 'file', id: `new-${state.uploads.length}`, name, size: parsed.bytes.byteLength, sha1,
        etag: `etag-new-${state.uploads.length}`,
        created_at: T1, modified_at: T1,
        content_created_at: parsed.attributes['content_created_at'] ?? T1,
        content_modified_at: parsed.attributes['content_modified_at'] ?? T1,
        parent: { id: parentId, type: 'folder' },
        version_number: 1,
      }],
    });
    return;
  }

  match = /(?:\/api\/2\.0|\/gateway\/box\/[^/]+\/upload)\/files\/([^/]+)\/content\/?$/.exec(pathname);
  if (match !== null && method === 'POST') {
    sendJson(res, 201, { total_count: 1, entries: [] });
    return;
  }

  match = /\/2\.0\/files\/([^/]+)\/?$/.exec(pathname);
  if (match !== null) {
    const id = match[1]!;
    const entry = FILES.find((candidate) => candidate.id === id);
    if (method === 'DELETE') {
      sendJson(res, 204, {});
      return;
    }
    if (method === 'GET') {
      if (entry === undefined) {
        sendError(res, 404, 'not_found', 'File not found');
        return;
      }
      sendJson(res, 200, fileMini(entry));
      return;
    }
  }

  sendError(res, 404, 'not_found', 'Ruta no implementada por el servidor falso');
}

export async function createFakeBoxServer(): Promise<FakeBoxServer> {
  const state: FakeBoxState = { requests: [], uploads: [], error: null };
  const server: Server = createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      sendError(res, 400, 'bad_request', 'URL inválida');
      return;
    }
    void handle(req, res, state, url).catch(() => {
      if (!res.headersSent) sendError(res, 500, 'internal_server_error', 'fallo del servidor falso');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    }),
  };
}

// Cliente ya apuntado al servidor falso. En gateway se usan las mismas rutas del
// gateway para comprobar que no se envía Authorization.
export function createTestClient(server: FakeBoxServer, auth: BoxAuth = { kind: 'gateway', connectionId: 'conn-42' }): BoxClient {
  const prefix = auth.kind === 'gateway' ? `${server.baseUrl}/gateway/box/conn-42` : server.baseUrl;
  return createBoxClient({
    auth,
    apiBase: `${prefix}/2.0`,
    uploadBase: auth.kind === 'gateway' ? `${prefix}/upload` : `${prefix}/api/2.0`,
  });
}

export function explodingTransport(): HttpTransport {
  return async () => {
    throw new Error('el transporte no debió ser llamado');
  };
}

// Transporte que devuelve un error HTTP carente de JSON, para comprobar que ni
// así se interpreta como ausencia de datos.
export function malformedErrorTransport(status = 500): HttpTransport {
  return async () => ({ status, headers: {}, body: bytesOf('no es JSON') });
}

export function responseText(body: Uint8Array): string {
  return textOf(body);
}
