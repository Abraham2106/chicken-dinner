// Cliente de Box: carpetas recursivas y paginadas, información con sha1,
// descarga, versiones, metadatos, búsqueda y subida de archivos NUEVOS y fechados.
// Documentación oficial leída antes de escribir este cliente:
//  - https://developer.box.com/reference/ (folders, files, search, metadata, versions)
//  - https://developer.box.com/reference/post-files-content/ (multipart: attributes antes que file)
//  - https://developer.box.com/guides/api-calls/types-and-formats (RFC 3339)
//  - https://developer.box.com/guides/getting-started/free-developer-plan (1 versión, sin historial)
//  - https://developer.box.com/guides/downloads/file (302 a dl.boxcloud.com)
// Toda petición pasa por guardRequest; un error de API siempre se lanza, nunca se
// transforma en "no" ni en una lista vacía.

import { randomBytes } from 'node:crypto';
import { BoxError, BoxHttpError } from './errors.ts';
import { guardRequest } from './guard.ts';
import {
  bytesOf,
  fetchTransport,
  joinUrl,
  parseJson,
  resolveBases,
  textOf,
  withQuery,
  type HttpMethod,
  type HttpTransport,
  type HttpResponse,
} from './transport.ts';
import type {
  BoxClient,
  BoxClientOptions,
  BoxDownload,
  BoxFileInfo,
  BoxItem,
  BoxItemType,
  BoxMarkerPage,
  BoxMetadataInstance,
  BoxOffsetPage,
  BoxSearchHit,
  BoxSearchOptions,
  BoxUploadNewFileInput,
  BoxUploadedFile,
  BoxVersion,
  DownloadOptions,
  ListFolderPageOptions,
  MetadataOptions,
  OffsetOptions,
  WalkFolderOptions,
} from './types.ts';

const FILE_FIELDS = 'id,type,name,size,sha1,etag,created_at,modified_at';
const VERSION_FIELDS = 'id,type,sha1,name,size,created_at,modified_at,uploader_display_name,version_number';
const ID_PATTERN = /^[A-Za-z0-9_.-]+$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

interface Multipart {
  readonly body: Uint8Array;
  readonly contentType: string;
}

interface RawCall {
  readonly method: HttpMethod;
  readonly url: string;
  readonly json?: unknown;
  readonly multipart?: Multipart;
  readonly signal?: AbortSignal;
}

function asObject(value: unknown, context: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BoxError('unexpected_response', `${context}: se esperaba un objeto`);
  }
  return value as Record<string, unknown>;
}

function readArray(value: Record<string, unknown>, key: string, context: string): readonly unknown[] {
  const raw = value[key];
  if (!Array.isArray(raw)) throw new BoxError('unexpected_response', `${context}: falta "${key}" como array`);
  return raw;
}

function readString(value: Record<string, unknown>, key: string, context: string): string {
  const raw = value[key];
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new BoxError('unexpected_response', `${context}: falta "${key}" como texto`);
  }
  return raw;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown, context: string, key: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BoxError('unexpected_response', `${context}: "${key}" no es un número válido`);
  }
  return value;
}

function requiredNumber(value: Record<string, unknown>, key: string, context: string): number {
  const raw = nullableNumber(value[key], context, key);
  if (raw === null) throw new BoxError('unexpected_response', `${context}: falta "${key}"`);
  return raw;
}

function nullableDate(value: unknown, context: string, key: string): Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new BoxError('unexpected_response', `${context}: "${key}" no es una fecha`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BoxError('unexpected_response', `${context}: "${key}" no es una fecha válida`);
  }
  return date;
}

function parseVersionNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

function validateId(value: string, what: string): string {
  if (!ID_PATTERN.test(value)) throw new BoxError('invalid_option', `${what} inválido`);
  return value;
}

function validateName(value: string): string {
  if (value.length === 0 || value.length > 255 || /[\\/"\r\n]/.test(value)) {
    throw new BoxError('invalid_option', 'nombre de archivo inválido');
  }
  return value;
}

function clampLimit(value: number | undefined, fallback: number, max: number, what: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new BoxError('invalid_option', `${what} debe ser un entero entre 1 y ${max}`);
  }
  return value;
}

function clampOffset(value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0 || value > 10000) {
    throw new BoxError('invalid_option', 'offset debe ser un entero entre 0 y 10000');
  }
  return value;
}

function formatDate(value: Date | string, what: string): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new BoxError('invalid_option', `${what} no es una fecha válida`);
    return value.toISOString();
  }
  if (!RFC3339.test(value)) {
    throw new BoxError('invalid_option', `${what} debe ser una fecha RFC 3339 válida`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new BoxError('invalid_option', `${what} no es una fecha válida`);
  return parsed.toISOString();
}

function nextOffsetOf(offset: number, limit: number, count: number, total: number | null): number | null {
  if (total === null) return null;
  const step = count > 0 ? count : limit;
  return offset + step < total ? offset + step : null;
}

function errorEnvelope(body: Uint8Array): { apiCode: string | null; message: string; requestId: string | null } {
  try {
    const parsed = asObject(JSON.parse(textOf(body)) as unknown, 'error');
    return {
      apiCode: nullableString(parsed['code']),
      message: nullableString(parsed['message']) ?? '',
      requestId: nullableString(parsed['request_id']),
    };
  } catch {
    return { apiCode: null, message: '', requestId: null };
  }
}

function assertStatus(response: HttpResponse, context: string): HttpResponse {
  if (response.status >= 200 && response.status < 300) return response;
  const detail = errorEnvelope(response.body);
  throw new BoxHttpError(response.status, detail.apiCode, detail.requestId, context, detail.message);
}

function jsonBody(response: HttpResponse, context: string): Record<string, unknown> {
  return asObject(parseJson(response.body, context), context);
}

// Cuerpo multipart con dos partes, en el orden que exige Box: attributes y luego file.
// https://developer.box.com/reference/post-files-content/
export function buildMultipart(attributes: unknown, bytes: Uint8Array, fileName: string): Multipart {
  const boundary = `----box${randomBytes(12).toString('hex')}`;
  const head = bytesOf(
    `--${boundary}\r\n` +
      'Content-Disposition: form-data; name="attributes"\r\n' +
      'Content-Type: application/json\r\n\r\n' +
      `${JSON.stringify(attributes)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      'Content-Type: application/octet-stream\r\n\r\n',
  );
  const tail = bytesOf(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.byteLength + bytes.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(bytes, head.byteLength);
  body.set(tail, head.byteLength + bytes.byteLength);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function mapItem(raw: unknown, context: string, path: string): BoxItem {
  const value = asObject(raw, context);
  const type = readString(value, 'type', context);
  if (type !== 'file' && type !== 'folder' && type !== 'web_link') {
    throw new BoxError('unexpected_response', `${context}: tipo de item desconocido`);
  }
  const name = readString(value, 'name', context);
  return {
    type: type as BoxItemType,
    id: readString(value, 'id', context),
    name,
    path: path === '' ? name : path,
    size: nullableNumber(value['size'], context, 'size'),
    sha1: nullableString(value['sha1']),
    etag: nullableString(value['etag']),
    createdAt: nullableDate(value['created_at'], context, 'created_at'),
    modifiedAt: nullableDate(value['modified_at'], context, 'modified_at'),
  };
}

function mapFileInfo(raw: unknown, context: string): BoxFileInfo {
  const value = asObject(raw, context);
  const parent = value['parent'];
  const parentId = parent === null || parent === undefined
    ? null
    : readString(asObject(parent, `${context}.parent`), 'id', `${context}.parent`);
  return {
    id: readString(value, 'id', context),
    name: readString(value, 'name', context),
    sha1: nullableString(value['sha1']),
    size: requiredNumber(value, 'size', context),
    etag: nullableString(value['etag']),
    createdAt: nullableDate(value['created_at'], context, 'created_at'),
    modifiedAt: nullableDate(value['modified_at'], context, 'modified_at'),
    contentCreatedAt: nullableDate(value['content_created_at'], context, 'content_created_at'),
    contentModifiedAt: nullableDate(value['content_modified_at'], context, 'content_modified_at'),
    parentId,
    versionNumber: parseVersionNumber(value['version_number']),
  };
}

function mapVersion(raw: unknown, context: string): BoxVersion {
  const value = asObject(raw, context);
  const versionNumber = value['version_number'];
  return {
    id: readString(value, 'id', context),
    sha1: nullableString(value['sha1']),
    size: nullableNumber(value['size'], context, 'size'),
    createdAt: nullableDate(value['created_at'], context, 'created_at'),
    modifiedAt: nullableDate(value['modified_at'], context, 'modified_at'),
    uploaderDisplayName: nullableString(value['uploader_display_name']),
    versionNumber: typeof versionNumber === 'string' || typeof versionNumber === 'number'
      ? String(versionNumber)
      : null,
  };
}

function mapMetadata(raw: unknown, context: string): BoxMetadataInstance {
  const value = asObject(raw, context);
  const version = requiredNumber(value, '$version', context);
  const values: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!key.startsWith('$')) values[key] = item;
  }
  return Object.freeze({
    scope: readString(value, '$scope', context),
    templateKey: readString(value, '$template', context),
    version,
    values: Object.freeze(values),
  });
}

function mapSearchHit(raw: unknown, context: string): BoxSearchHit {
  const value = asObject(raw, context);
  const type = readString(value, 'type', context);
  if (type !== 'file' && type !== 'folder' && type !== 'web_link') {
    throw new BoxError('unexpected_response', `${context}: tipo de resultado desconocido`);
  }
  const collection = value['path_collection'];
  const names: string[] = [];
  if (collection !== null && collection !== undefined) {
    const entries = readArray(asObject(collection, `${context}.path_collection`), 'entries', `${context}.path_collection`);
    for (const entry of entries) {
      names.push(readString(asObject(entry, `${context}.path_collection`), 'name', `${context}.path_collection`));
    }
  }
  names.push(readString(value, 'name', context));
  const parent = value['parent'];
  return {
    id: readString(value, 'id', context),
    type: type as BoxItemType,
    name: readString(value, 'name', context),
    sha1: nullableString(value['sha1']),
    size: nullableNumber(value['size'], context, 'size'),
    parentId: parent === null || parent === undefined
      ? null
      : readString(asObject(parent, `${context}.parent`), 'id', `${context}.parent`),
    path: names.join('/'),
  };
}

function mapUploadedFile(raw: unknown, context: string): BoxUploadedFile {
  const value = asObject(raw, context);
  return {
    id: readString(value, 'id', context),
    name: readString(value, 'name', context),
    sha1: nullableString(value['sha1']),
    size: requiredNumber(value, 'size', context),
    etag: nullableString(value['etag']),
    createdAt: nullableDate(value['created_at'], context, 'created_at'),
    modifiedAt: nullableDate(value['modified_at'], context, 'modified_at'),
    contentCreatedAt: nullableDate(value['content_created_at'], context, 'content_created_at'),
    contentModifiedAt: nullableDate(value['content_modified_at'], context, 'content_modified_at'),
  };
}

export function createBoxClient(options: BoxClientOptions): BoxClient {
  const bases = resolveBases(options.auth, { apiBase: options.apiBase, uploadBase: options.uploadBase });
  const transport: HttpTransport = options.transport ?? fetchTransport();

  async function raw(call: RawCall): Promise<HttpResponse> {
    guardRequest(call.method, call.url);
    const headers: Record<string, string> = { ...bases.headers };
    let body: Uint8Array | undefined;
    if (call.multipart !== undefined) {
      body = call.multipart.body;
      headers['content-type'] = call.multipart.contentType;
    } else if (call.json !== undefined) {
      body = bytesOf(JSON.stringify(call.json));
      headers['content-type'] = 'application/json';
    }
    return transport({ method: call.method, url: call.url, headers, body, signal: call.signal });
  }

  async function jsonCall(call: RawCall, context: string): Promise<Record<string, unknown>> {
    return jsonBody(assertStatus(await raw(call), context), context);
  }

  async function listFolderPage(options: ListFolderPageOptions = {}): Promise<BoxMarkerPage<BoxItem>> {
    const folderId = validateId(options.folderId ?? '0', 'folderId');
    const limit = clampLimit(options.limit, 100, 1000, 'limit');
    const url = withQuery(joinUrl(bases.apiBase, `/folders/${folderId}/items`), {
      fields: FILE_FIELDS,
      usemarker: 1,
      limit,
      marker: options.marker,
    });
    const body = await jsonCall({ method: 'GET', url, signal: options.signal }, `listar carpeta ${folderId}`);
    const entries = readArray(body, 'entries', `listar carpeta ${folderId}`).map((entry) =>
      mapItem(entry, `listar carpeta ${folderId}`, ''),
    );
    const nextMarker = nullableString(body['next_marker']);
    const total = nullableNumber(body['total_count'], `listar carpeta ${folderId}`, 'total_count');
    const offset = nullableNumber(body['offset'], `listar carpeta ${folderId}`, 'offset');
    return {
      entries,
      nextMarker,
      totalCount: total,
      limit: requiredNumber(body, 'limit', `listar carpeta ${folderId}`),
      offset,
    };
  }

  async function* walkFolder(options: WalkFolderOptions = {}): AsyncGenerator<BoxItem, void, unknown> {
    const pageSize = clampLimit(options.pageSize, 1000, 1000, 'pageSize');
    const rootId = validateId(options.rootFolderId ?? '0', 'rootFolderId');
    const stack: Array<{ readonly id: string; readonly path: string; readonly depth: number }> = [
      { id: rootId, path: '', depth: 0 },
    ];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (options.maxDepth !== undefined && node.depth >= options.maxDepth) continue;
      let marker: string | undefined;
      do {
        const page = await listFolderPage({ folderId: node.id, limit: pageSize, marker, signal: options.signal });
        for (const item of page.entries) {
          const path = node.path === '' ? item.name : `${node.path}/${item.name}`;
          const enriched: BoxItem = { ...item, path };
          if (item.type !== 'folder' || options.includeFolders !== false) yield enriched;
          if (item.type === 'folder') stack.push({ id: item.id, path, depth: node.depth + 1 });
        }
        marker = page.nextMarker ?? undefined;
      } while (marker !== undefined);
    }
  }

  async function getFileInfo(fileId: string, options: { signal?: AbortSignal } = {}): Promise<BoxFileInfo> {
    const id = validateId(fileId, 'fileId');
    const url = withQuery(joinUrl(bases.apiBase, `/files/${id}`), {
      fields: `${FILE_FIELDS},parent,created_at,modified_at,content_created_at,content_modified_at,version_number`,
    });
    const body = await jsonCall({ method: 'GET', url, signal: options.signal }, `info de archivo ${id}`);
    return mapFileInfo(body, `info de archivo ${id}`);
  }

  async function downloadFile(fileId: string, options: DownloadOptions = {}): Promise<BoxDownload> {
    const id = validateId(fileId, 'fileId');
    const url = withQuery(joinUrl(bases.apiBase, `/files/${id}/content`), { version: options.version });
    const response = assertStatus(
      await raw({ method: 'GET', url, signal: options.signal }),
      `descargar archivo ${id}`,
    );
    return {
      bytes: response.body,
      contentType: nullableString(response.headers['content-type']),
      fileId: id,
      version: options.version ?? null,
    };
  }

  async function listVersions(fileId: string, options: OffsetOptions = {}): Promise<BoxOffsetPage<BoxVersion>> {
    const id = validateId(fileId, 'fileId');
    const limit = clampLimit(options.limit, 100, 1000, 'limit');
    const offset = clampOffset(options.offset);
    const url = withQuery(joinUrl(bases.apiBase, `/files/${id}/versions`), {
      fields: VERSION_FIELDS,
      limit,
      offset,
    });
    const context = `versiones de ${id}`;
    const body = await jsonCall({ method: 'GET', url, signal: options.signal }, context);
    const entries = readArray(body, 'entries', context).map((entry) => mapVersion(entry, context));
    const total = nullableNumber(body['total_count'], context, 'total_count');
    return {
      entries,
      totalCount: total,
      limit: requiredNumber(body, 'limit', context),
      offset,
      nextOffset: nextOffsetOf(offset, limit, entries.length, total),
    };
  }

  async function listMetadata(fileId: string, options: MetadataOptions = {}): Promise<readonly BoxMetadataInstance[]> {
    const id = validateId(fileId, 'fileId');
    const url = withQuery(joinUrl(bases.apiBase, `/files/${id}/metadata`), { view: options.view ?? 'hydrated' });
    const context = `metadatos de ${id}`;
    const body = await jsonCall({ method: 'GET', url, signal: options.signal }, context);
    // Solo un 200 con "entries: []" legítimo devuelve lista vacía; cualquier error se lanza arriba.
    return readArray(body, 'entries', context).map((entry) => mapMetadata(entry, context));
  }

  async function getMetadata(
    fileId: string,
    scope: string,
    templateKey: string,
    options: MetadataOptions = {},
  ): Promise<BoxMetadataInstance | null> {
    const id = validateId(fileId, 'fileId');
    if (scope.length === 0 || templateKey.length === 0) throw new BoxError('invalid_option', 'scope/template inválidos');
    const path = `/files/${id}/metadata/${encodeURIComponent(scope)}/${encodeURIComponent(templateKey)}`;
    const url = withQuery(joinUrl(bases.apiBase, path), { view: options.view ?? 'hydrated' });
    const context = `metadato ${scope}/${templateKey} de ${id}`;
    const response = await raw({ method: 'GET', url, signal: options.signal });
    // instance_not_found es la ausencia documentada, no un fallo de la API.
    // Cualquier otro error (401, 403, 404 distinto, 5xx...) se lanza.
    if (response.status === 404) {
      const detail = errorEnvelope(response.body);
      if (detail.apiCode === 'instance_not_found') return null;
    }
    return mapMetadata(jsonBody(assertStatus(response, context), context), context);
  }

  async function search(options: BoxSearchOptions): Promise<BoxOffsetPage<BoxSearchHit>> {
    if (options.query.trim().length === 0) throw new BoxError('invalid_option', 'query no puede estar vacía');
    const limit = clampLimit(options.limit, 30, 200, 'limit');
    const offset = clampOffset(options.offset);
    const ancestors = options.ancestorFolderIds?.map((id) => validateId(id, 'ancestorFolderId')) ?? [];
    const url = withQuery(joinUrl(bases.apiBase, '/search'), {
      query: options.query,
      ancestor_folder_ids: ancestors.length > 0 ? ancestors.join(',') : undefined,
      type: options.type,
      content_types: options.contentTypes?.join(','),
      fields: options.fields?.join(','),
      limit,
      offset,
    });
    const context = `búsqueda "${options.query.replace(/[\r\n]/g, ' ')}"`;
    const body = await jsonCall({ method: 'GET', url, signal: options.signal }, context);
    const entries = readArray(body, 'entries', context).map((entry) => mapSearchHit(entry, context));
    const total = nullableNumber(body['total_count'], context, 'total_count');
    return {
      entries,
      totalCount: total,
      limit: requiredNumber(body, 'limit', context),
      offset,
      nextOffset: nextOffsetOf(offset, limit, entries.length, total),
    };
  }

  async function uploadNewFile(input: BoxUploadNewFileInput): Promise<BoxUploadedFile> {
    const name = validateName(input.name);
    const parentId = validateId(input.parentId, 'parentId');
    const attributes: Record<string, unknown> = { name, parent: { id: parentId } };
    if (input.contentCreatedAt !== undefined) {
      attributes['content_created_at'] = formatDate(input.contentCreatedAt, 'contentCreatedAt');
    }
    if (input.contentModifiedAt !== undefined) {
      attributes['content_modified_at'] = formatDate(input.contentModifiedAt, 'contentModifiedAt');
    }
    const multipart = buildMultipart(attributes, input.bytes, name);
    const url = joinUrl(bases.uploadBase, '/files/content');
    const context = `subir archivo nuevo ${name}`;
    const body = await jsonCall(
      { method: 'POST', url, multipart, signal: input.signal },
      context,
    );
    const entries = readArray(body, 'entries', context);
    const first = entries[0];
    if (first === undefined) throw new BoxError('unexpected_response', `${context}: la respuesta no tiene entradas`);
    return mapUploadedFile(first, context);
  }

  return {
    authMode: options.auth.kind,
    listFolderPage,
    walkFolder,
    getFileInfo,
    downloadFile,
    listVersions,
    listMetadata,
    getMetadata,
    search,
    uploadNewFile,
  };
}
