// Adapter Box del puerto BlobStore, sobre la Box API.
// Referencia: https://developer.box.com/reference/
//  - Subir archivo:            POST upload.box.com/api/2.0/files/content (multipart)
//  - Nueva versión:            POST upload.box.com/api/2.0/files/{id}/content
//  - Descargar:                GET  api.box.com/2.0/files/{id}/content
//  - Metadatos del archivo:    GET  api.box.com/2.0/files/{id}
//  - Borrar:                   DELETE api.box.com/2.0/files/{id}
//  - Listar carpeta:           GET  api.box.com/2.0/folders/{id}/items (limit/offset)
//  - Crear carpeta:            POST api.box.com/2.0/folders
//  - Propiedades globales:     /2.0/files/{id}/metadata/global/properties
//
// Mapeo de claves: cada segmento de la clave es un nombre de carpeta o archivo bajo la
// carpeta raíz configurada (por defecto "0"). Box identifica por ID, así que los IDs
// de carpeta se cachean por ruta. Los ETag de Box se exponen entre comillas.
//
// Autenticación, dos modos:
//  - { kind: 'token', accessToken }: Authorization Bearer contra api.box.com directo.
//  - { kind: 'gateway', connectionId }: gateway de connectors de Sprites
//    (https://api.sprites.dev/v1/gateway/box/<connection_id>/<path>), sin Authorization:
//    el token nunca sale del gateway. Las rutas se componen sobre el mismo prefijo.

import { randomBytes } from 'node:crypto';
import { createBlobStore, computeEtag, type BlobDriver, type RawObject, type RawPutInput } from './core.ts';
import { BlobError, quoteEtag, type BlobMeta, type BlobStore, type ListPage } from './port.ts';
import { assertStatus, fetchTransport, textOf, type HttpResponse, type HttpTransport } from './transport.ts';

export const BOX_API_BASE = 'https://api.box.com/2.0';
export const BOX_UPLOAD_BASE = 'https://upload.box.com/api/2.0';
export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway/box';

export type BoxAuth =
  | { kind: 'token'; accessToken: string }
  | { kind: 'gateway'; connectionId: string };

export interface BoxAdapterOptions {
  auth: BoxAuth;
  // Carpeta raíz del store. "0" es la raíz del usuario o del enterprise.
  rootFolderId?: string;
  transport?: HttpTransport;
  name?: string;
  now?: () => Date;
  // Bases explícitas (tests o hosts alternativos). Por defecto según el modo de auth.
  apiBase?: string;
  uploadBase?: string;
}

const CONTENT_TYPE_PROP = 'contentType';
const SYSTEM_KEY = /^\$/;

interface BoxItem {
  type: 'file' | 'folder';
  id: string;
  name: string;
  size: number;
  etag: string | undefined;
  modified: Date;
}

function boxError(response: HttpResponse, context: string): never {
  let detail = '';
  try {
    const parsed = JSON.parse(textOf(response.body)) as { code?: string; message?: string };
    detail = [parsed.code, parsed.message].filter(Boolean).join(': ');
  } catch {
    detail = '';
  }
  assertStatus(response, [], context, () => detail);
  throw new BlobError('network', `${context}: respuesta inesperada`);
}

function parseJson(response: HttpResponse, context: string): unknown {
  try {
    return JSON.parse(textOf(response.body)) as unknown;
  } catch (error) {
    throw new BlobError('network', `${context}: JSON inválido`, { cause: error });
  }
}

function splitKey(key: string): string[] {
  return key.split('/');
}

// Cuerpo multipart/form-data con el JSON de atributos y el archivo.
export function buildMultipart(attributes: unknown, bytes: Uint8Array): { body: Uint8Array; contentType: string } {
  const boundary = `----blob${randomBytes(12).toString('hex')}`;
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="attributes"\r\n` +
      `Content-Type: application/json\r\n\r\n${JSON.stringify(attributes)}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="file"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.byteLength + bytes.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(bytes, head.byteLength);
  body.set(tail, head.byteLength + bytes.byteLength);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function etagOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return raw.startsWith('"') ? raw : quoteEtag(raw);
}

export function createBoxDriver(options: BoxAdapterOptions): BlobDriver {
  const transport = options.transport ?? fetchTransport;
  const gateway = options.auth.kind === 'gateway';
  const apiBase = options.apiBase ?? (gateway
    ? `${SPRITES_GATEWAY_BASE}/${(options.auth as { connectionId: string }).connectionId}/2.0`
    : BOX_API_BASE);
  const uploadBase = options.uploadBase ?? (gateway
    ? `${SPRITES_GATEWAY_BASE}/${(options.auth as { connectionId: string }).connectionId}/api/2.0`
    : BOX_UPLOAD_BASE);
  const rootId = options.rootFolderId ?? '0';
  const now = options.now ?? (() => new Date());
  const folderCache = new Map<string, string>();
  folderCache.set('', rootId);

  function authHeaders(): Record<string, string> {
    if (options.auth.kind === 'token') return { authorization: `Bearer ${options.auth.accessToken}` };
    return {};
  }

  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    init: { json?: unknown; body?: Uint8Array; contentType?: string; patch?: boolean } = {},
  ): Promise<HttpResponse> {
    const headers: Record<string, string> = { ...authHeaders() };
    let body: Uint8Array | undefined;
    if (init.json !== undefined) {
      headers['content-type'] = init.patch ? 'application/json-patch+json' : 'application/json';
      body = new TextEncoder().encode(JSON.stringify(init.json));
    } else if (init.body !== undefined) {
      body = init.body;
      headers['content-type'] = init.contentType ?? 'application/octet-stream';
    }
    return transport({ method, url: new URL(url), headers, body });
  }

  async function listChildren(folderId: string): Promise<BoxItem[]> {
    const items: BoxItem[] = [];
    let offset = 0;
    for (;;) {
      const res = await call('GET', `${apiBase}/folders/${folderId}/items?limit=1000&offset=${offset}&fields=type,id,name,size,etag,modified_at`);
      assertStatus(res, [], `listar carpeta ${folderId}`, () => '');
      const parsed = parseJson(res, 'listado') as {
        entries: Array<{ type: string; id: string; name: string; size?: number; etag?: string; modified_at?: string }>;
        total_count: number;
      };
      for (const e of parsed.entries) {
        if (e.type !== 'file' && e.type !== 'folder') continue;
        items.push({
          type: e.type,
          id: e.id,
          name: e.name,
          size: e.size ?? 0,
          etag: etagOf(e.etag),
          modified: e.modified_at ? new Date(e.modified_at) : now(),
        });
      }
      offset += parsed.entries.length;
      if (parsed.entries.length === 0 || offset >= parsed.total_count) break;
    }
    return items;
  }

  // Resuelve la carpeta padre de una clave. Con create=true crea las carpetas que falten.
  async function parentOf(key: string, create: boolean): Promise<{ parentId: string; name: string } | undefined> {
    const segments = splitKey(key);
    const name = segments[segments.length - 1]!;
    let parentId = rootId;
    let path = '';
    for (const segment of segments.slice(0, -1)) {
      path = path === '' ? segment : `${path}/${segment}`;
      const cached = folderCache.get(path);
      if (cached !== undefined) {
        parentId = cached;
        continue;
      }
      const found = (await listChildren(parentId)).find((i) => i.type === 'folder' && i.name === segment);
      if (found !== undefined) {
        folderCache.set(path, found.id);
        parentId = found.id;
        continue;
      }
      if (!create) return undefined;
      const res = await call('POST', `${apiBase}/folders`, { json: { name: segment, parent: { id: parentId } } });
      if (res.status === 409) {
        // Carrera: otro escritor creó la carpeta; se vuelve a consultar.
        const again = (await listChildren(parentId)).find((i) => i.type === 'folder' && i.name === segment);
        if (again === undefined) throw new BlobError('network', `carpeta ${path} en conflicto sin ID`);
        folderCache.set(path, again.id);
        parentId = again.id;
        continue;
      }
      if (res.status >= 300) boxError(res, `crear carpeta ${path}`);
      const created = parseJson(res, `crear carpeta ${path}`) as { id: string };
      folderCache.set(path, created.id);
      parentId = created.id;
    }
    return { parentId, name };
  }

  async function fileIdOf(key: string): Promise<string | undefined> {
    const parent = await parentOf(key, false);
    if (parent === undefined) return undefined;
    const found = (await listChildren(parent.parentId)).find((i) => i.type === 'file' && i.name === parent.name);
    return found?.id;
  }

  async function readProperties(fileId: string): Promise<Record<string, string>> {
    const res = await call('GET', `${apiBase}/files/${fileId}/metadata/global/properties`);
    if (res.status === 404) return {};
    assertStatus(res, [], `leer metadata de ${fileId}`, () => '');
    const raw = parseJson(res, 'metadata') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!SYSTEM_KEY.test(k) && typeof v === 'string') out[k] = v;
    }
    return out;
  }

  // Escribe las propiedades globales: POST si no hay set previo; si ya existe, JSON Patch
  // con add/replace/remove según la diferencia con lo guardado.
  async function writeProperties(fileId: string, next: Record<string, string>): Promise<void> {
    const created = await call('POST', `${apiBase}/files/${fileId}/metadata/global/properties`, { json: next });
    if (created.status < 300) return;
    if (created.status !== 409) boxError(created, `escribir metadata de ${fileId}`);
    const current = await readProperties(fileId);
    const ops: Array<{ op: 'add' | 'replace' | 'remove'; path: string; value?: string }> = [];
    for (const [k, v] of Object.entries(next)) {
      if (!(k in current)) ops.push({ op: 'add', path: `/${k}`, value: v });
      else if (current[k] !== v) ops.push({ op: 'replace', path: `/${k}`, value: v });
    }
    for (const k of Object.keys(current)) {
      if (!(k in next)) ops.push({ op: 'remove', path: `/${k}` });
    }
    if (ops.length === 0) return;
    const patched = await call('PUT', `${apiBase}/files/${fileId}/metadata/global/properties`, { json: ops, patch: true });
    assertStatus(patched, [], `actualizar metadata de ${fileId}`, () => '');
  }

  async function metaOf(key: string, fileId: string): Promise<BlobMeta> {
    const res = await call('GET', `${apiBase}/files/${fileId}?fields=id,name,size,etag,modified_at`);
    assertStatus(res, [], `leer archivo ${fileId}`, () => '');
    const file = parseJson(res, 'archivo') as { size: number; etag?: string; modified_at?: string };
    const props = await readProperties(fileId);
    const { [CONTENT_TYPE_PROP]: contentType, ...metadata } = props;
    return {
      key,
      size: file.size,
      etag: etagOf(file.etag) ?? quoteEtag(fileId),
      contentType,
      metadata: Object.freeze(metadata),
      lastModified: file.modified_at ? new Date(file.modified_at) : now(),
    };
  }

  // Recorre el árbol solo por las carpetas que pueden contener claves con ese prefijo.
  async function collectFiles(prefix: string): Promise<Array<{ key: string; item: BoxItem }>> {
    const out: Array<{ key: string; item: BoxItem }> = [];
    const queue: Array<{ id: string; path: string }> = [{ id: rootId, path: '' }];
    while (queue.length > 0) {
      const { id, path } = queue.shift()!;
      for (const item of await listChildren(id)) {
        const key = path === '' ? item.name : `${path}/${item.name}`;
        if (item.type === 'folder') {
          const folderPath = `${key}/`;
          if (folderPath.startsWith(prefix) || prefix.startsWith(folderPath)) {
            folderCache.set(key, item.id);
            queue.push({ id: item.id, path: key });
          }
        } else if (key.startsWith(prefix)) {
          out.push({ key, item });
        }
      }
    }
    return out;
  }

  return {
    name: options.name ?? 'box',

    async writeObject(input: RawPutInput): Promise<BlobMeta> {
      const parent = (await parentOf(input.key, true))!;
      const existing = (await listChildren(parent.parentId)).find((i) => i.type === 'file' && i.name === parent.name);
      const upload = buildMultipart(
        existing === undefined ? { name: parent.name, parent: { id: parent.parentId } } : { name: parent.name },
        input.bytes,
      );
      const res = existing === undefined
        ? await call('POST', `${uploadBase}/files/content`, { body: upload.body, contentType: upload.contentType })
        : await call('POST', `${uploadBase}/files/${existing.id}/content`, { body: upload.body, contentType: upload.contentType });
      assertStatus(res, [], `subir ${input.key}`, () => '');
      const entry = (parseJson(res, 'subida') as { entries: Array<{ id: string; etag?: string }> }).entries[0];
      if (entry === undefined) throw new BlobError('network', `subida de ${input.key} sin entrada`);
      const props: Record<string, string> = { ...input.metadata };
      if (input.contentType !== undefined) props[CONTENT_TYPE_PROP] = input.contentType;
      await writeProperties(entry.id, props);
      return {
        key: input.key,
        size: input.bytes.byteLength,
        etag: etagOf(entry.etag) ?? computeEtag(input.bytes),
        contentType: input.contentType,
        metadata: Object.freeze({ ...input.metadata }),
        lastModified: now(),
      };
    },

    async readObject(key, range): Promise<RawObject | undefined> {
      const fileId = await fileIdOf(key);
      if (fileId === undefined) return undefined;
      const meta = await metaOf(key, fileId);
      const res = await call('GET', `${apiBase}/files/${fileId}/content`);
      assertStatus(res, [], `descargar ${key}`, () => '');
      const bytes = range === undefined ? res.body : res.body.slice(range.start, range.end + 1);
      return { meta, bytes: new Uint8Array(bytes) };
    },

    async headObject(key): Promise<BlobMeta | undefined> {
      const fileId = await fileIdOf(key);
      if (fileId === undefined) return undefined;
      return metaOf(key, fileId);
    },

    async removeObject(key): Promise<boolean> {
      const fileId = await fileIdOf(key);
      if (fileId === undefined) return false;
      const res = await call('DELETE', `${apiBase}/files/${fileId}`);
      assertStatus(res, [204], `borrar ${key}`, () => '');
      return true;
    },

    async listObjects({ prefix, delimiter, limit, cursor }): Promise<ListPage> {
      const files = await collectFiles(prefix);
      const items = new Map<string, BoxItem | undefined>();
      for (const { key, item } of files) {
        const rest = key.slice(prefix.length);
        const at = delimiter === undefined ? -1 : rest.indexOf(delimiter);
        if (at >= 0) items.set(prefix + rest.slice(0, at + delimiter!.length), undefined);
        else items.set(key, item);
      }
      const sorted = [...items.keys()].sort();
      const start = cursor === undefined ? 0 : sorted.findIndex((k) => k > cursor);
      const from = start === -1 ? sorted.length : start;
      const page = sorted.slice(from, from + limit);
      const objects: BlobMeta[] = [];
      const prefixes: string[] = [];
      for (const k of page) {
        const item = items.get(k);
        if (item !== undefined) {
          objects.push({
            key: k,
            size: item.size,
            etag: item.etag ?? quoteEtag(item.id),
            contentType: undefined,
            metadata: Object.freeze({}),
            lastModified: item.modified,
          });
        } else {
          prefixes.push(k);
        }
      }
      const hasMore = from + limit < sorted.length;
      return { objects, prefixes, nextCursor: hasMore ? page[page.length - 1] : undefined };
    },
  };
}

// Store Box sobre una carpeta raíz. Sin copia nativa ni URLs firmadas: el core
// cubre copy por lectura y escritura, y Box no ofrece URLs prefirmadas estables.
export function createBoxBlobStore(options: BoxAdapterOptions): BlobStore {
  return createBlobStore(createBoxDriver(options));
}
