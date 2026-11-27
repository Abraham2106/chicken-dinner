// Servidor Box falso sobre node:http. Imita las rutas de la Box API que usa el adapter:
//  GET/POST /2.0/folders..., GET/DELETE /2.0/files/{id}, GET /2.0/files/{id}/content,
//  POST /api/2.0/files/content (multipart), POST /api/2.0/files/{id}/content,
//  /2.0/files/{id}/metadata/global/properties (GET, POST, PUT con JSON Patch).
// El servidor valida la autenticación según el modo:
//  - token: exige "Authorization: Bearer <token>".
//  - gateway: exige que NO llegue Authorization (el token vive en el gateway de Sprites).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { computeEtag } from '../../src/core.ts';

interface Node {
  id: string;
  type: 'file' | 'folder';
  name: string;
  parentId: string;
  bytes: Uint8Array;
  etag: string;
  modified: string;
  props: Record<string, string> | undefined;
}

export interface FakeBoxOptions {
  // Si se pasa, cada petición debe llevar exactamente "Authorization: Bearer <token>".
  bearerToken?: string;
  // Prefijo de ruta (modo gateway: /v1/gateway/box/<connection>).
  basePath?: string;
  // Raíz de la carpeta "0" ya existente.
  rootId?: string;
}

export interface FakeBox {
  server: Server;
  base: string;
  nodes: Map<string, Node>;
  requests: Array<{ method: string; path: string; authorization: string | undefined }>;
  close(): Promise<void>;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBuffer(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

// Parte un cuerpo multipart/form-data en { name, body } respetando bytes binarios.
export function parseMultipart(buf: Buffer, boundary: string): Array<{ name: string; body: Buffer }> {
  const delim = Buffer.from(`--${boundary}`);
  const parts: Array<{ name: string; body: Buffer }> = [];
  let pos = buf.indexOf(delim);
  while (pos !== -1) {
    const start = pos + delim.length;
    if (buf.subarray(start, start + 2).toString() === '--') break;
    const headerEnd = buf.indexOf('\r\n\r\n', start);
    if (headerEnd === -1) break;
    const headers = buf.subarray(start, headerEnd).toString('utf8');
    const next = buf.indexOf(delim, headerEnd + 4);
    if (next === -1) break;
    const body = buf.subarray(headerEnd + 4, next - 2);
    const name = /name="([^"]+)"/.exec(headers)?.[1] ?? '';
    parts.push({ name, body: Buffer.from(body) });
    pos = next;
  }
  return parts;
}

export async function startFakeBox(options: FakeBoxOptions = {}): Promise<FakeBox> {
  const basePath = options.basePath ?? '';
  const rootId = options.rootId ?? '0';
  const nodes = new Map<string, Node>();
  const requests: Array<{ method: string; path: string; authorization: string | undefined }> = [];
  let nextId = 100;
  const now = (): string => new Date('2024-05-01T12:00:00Z').toISOString();
  nodes.set(rootId, {
    id: rootId, type: 'folder', name: 'All Files', parentId: '', bytes: new Uint8Array(), etag: '0',
    modified: now(), props: undefined,
  });

  const children = (parentId: string): Node[] => [...nodes.values()].filter((n) => n.parentId === parentId && n.id !== rootId);

  function entryOf(n: Node): Record<string, unknown> {
    return { type: n.type, id: n.id, name: n.name, size: n.bytes.byteLength, etag: n.etag, modified_at: n.modified };
  }

  function props(n: Node): Record<string, unknown> {
    return { $id: n.id, $type: 'properties', $parent: 'file_' + n.id, ...(n.props ?? {}) };
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    const authorization = req.headers['authorization'];
    requests.push({ method, path: url.pathname, authorization });

    if (options.bearerToken !== undefined && authorization !== `Bearer ${options.bearerToken}`) {
      return json(res, 401, { type: 'error', status: 401, code: 'unauthorized', message: 'token ausente o inválido' });
    }
    if (options.bearerToken === undefined && authorization !== undefined) {
      return json(res, 401, { type: 'error', status: 401, code: 'unexpected_authorization', message: 'el gateway no recibe Authorization' });
    }

    let path = url.pathname;
    if (basePath !== '' && path.startsWith(basePath)) path = path.slice(basePath.length);
    const body = method === 'POST' || method === 'PUT' ? await readBuffer(req) : Buffer.alloc(0);

    // Subida de archivo nueva o nueva versión.
    const upload = /^\/api\/2\.0\/files(?:\/([^/]+))?\/content$/.exec(path);
    if (method === 'POST' && upload) {
      const boundary = /boundary=(.+)$/.exec(req.headers['content-type'] ?? '')?.[1];
      if (boundary === undefined) return json(res, 400, { type: 'error', status: 400, code: 'bad_request', message: 'multipart requerido' });
      const parts = parseMultipart(body, boundary);
      const attrs = JSON.parse(parts.find((p) => p.name === 'attributes')!.body.toString('utf8')) as { name: string; parent?: { id: string } };
      const fileBody = new Uint8Array(parts.find((p) => p.name === 'file')!.body);
      const existingId = upload[1];
      let node: Node;
      if (existingId !== undefined) {
        const current = nodes.get(existingId);
        if (current === undefined) return json(res, 404, { type: 'error', status: 404, code: 'not_found', message: 'archivo no existe' });
        node = { ...current, bytes: fileBody, etag: computeEtag(fileBody).slice(1, -1), modified: now() };
      } else {
        const parentId = attrs.parent?.id ?? rootId;
        const clash = children(parentId).find((c) => c.type === 'file' && c.name === attrs.name);
        if (clash !== undefined) return json(res, 409, { type: 'error', status: 409, code: 'item_name_in_use', message: 'nombre en uso' });
        node = {
          id: String(nextId++), type: 'file', name: attrs.name, parentId, bytes: fileBody,
          etag: computeEtag(fileBody).slice(1, -1), modified: now(), props: undefined,
        };
      }
      nodes.set(node.id, node);
      return json(res, 201, { total_count: 1, entries: [entryOf(node)] });
    }

    // Carpetas.
    if (method === 'POST' && path === '/2.0/folders') {
      const payload = JSON.parse(body.toString('utf8')) as { name: string; parent: { id: string } };
      const clash = children(payload.parent.id).find((c) => c.type === 'folder' && c.name === payload.name);
      if (clash !== undefined) return json(res, 409, { type: 'error', status: 409, code: 'item_name_in_use', message: 'carpeta existente' });
      const folder: Node = {
        id: String(nextId++), type: 'folder', name: payload.name, parentId: payload.parent.id,
        bytes: new Uint8Array(), etag: '1', modified: now(), props: undefined,
      };
      nodes.set(folder.id, folder);
      return json(res, 201, entryOf(folder));
    }

    const items = /^\/2\.0\/folders\/([^/]+)\/items$/.exec(path);
    if (method === 'GET' && items) {
      const all = children(items[1]!);
      const limit = Number(url.searchParams.get('limit') ?? '100');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const slice = all.slice(offset, offset + limit);
      return json(res, 200, { total_count: all.length, entries: slice.map(entryOf) });
    }

    // Propiedades globales del archivo.
    const meta = /^\/2\.0\/files\/([^/]+)\/metadata\/global\/properties$/.exec(path);
    if (meta) {
      const node = nodes.get(meta[1]!);
      if (node === undefined) return json(res, 404, { type: 'error', status: 404, code: 'not_found', message: 'archivo no existe' });
      if (method === 'GET') {
        if (node.props === undefined) return json(res, 404, { type: 'error', status: 404, code: 'instance_not_found', message: 'sin metadata' });
        return json(res, 200, props(node));
      }
      if (method === 'POST') {
        if (node.props !== undefined) return json(res, 409, { type: 'error', status: 409, code: 'instance_already_exists', message: 'ya existe' });
        node.props = JSON.parse(body.toString('utf8')) as Record<string, string>;
        return json(res, 201, props(node));
      }
      if (method === 'PUT') {
        if (node.props === undefined) return json(res, 404, { type: 'error', status: 404, code: 'instance_not_found', message: 'sin metadata' });
        const ops = JSON.parse(body.toString('utf8')) as Array<{ op: string; path: string; value?: string }>;
        const next = { ...node.props };
        for (const op of ops) {
          const key = op.path.slice(1);
          if (op.op === 'add' || op.op === 'replace') next[key] = op.value ?? '';
          else if (op.op === 'remove') delete next[key];
        }
        node.props = next;
        return json(res, 200, props(node));
      }
    }

    // Archivo: metadatos, descarga, borrado.
    const file = /^\/2\.0\/files\/([^/]+)(\/content)?$/.exec(path);
    if (file) {
      const node = nodes.get(file[1]!);
      if (node === undefined || node.type !== 'file') {
        return json(res, 404, { type: 'error', status: 404, code: 'not_found', message: 'archivo no existe' });
      }
      if (method === 'GET' && file[2] === '/content') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(node.bytes);
      }
      if (method === 'GET') return json(res, 200, entryOf(node));
      if (method === 'DELETE') {
        nodes.delete(node.id);
        res.writeHead(204);
        return res.end();
      }
    }

    return json(res, 404, { type: 'error', status: 404, code: 'unknown_route', message: `${method} ${path}` });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor sin puerto');
  return {
    server,
    base: `http://127.0.0.1:${address.port}${basePath}`,
    nodes,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
