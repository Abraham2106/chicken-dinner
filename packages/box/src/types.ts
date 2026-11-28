// Tipos públicos del cliente Box. Los nombres de campos de respuesta siguen la
// documentación oficial: https://developer.box.com/reference/
// Las fechas se normalizan a Date; los campos ausentes son null (nunca "" ni 0).

import type { BoxAuth, HttpTransport } from './transport.ts';

export type BoxItemType = 'file' | 'folder' | 'web_link';

export interface BoxItem {
  readonly type: BoxItemType;
  readonly id: string;
  readonly name: string;
  // Ruta relativa a la carpeta desde la que se listó, incluido el nombre del item.
  readonly path: string;
  readonly size: number | null;
  readonly sha1: string | null;
  readonly etag: string | null;
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
}

export interface BoxMarkerPage<T> {
  readonly entries: readonly T[];
  readonly nextMarker: string | null;
  readonly totalCount: number | null;
  readonly limit: number;
  readonly offset: number | null;
}

export interface BoxOffsetPage<T> {
  readonly entries: readonly T[];
  readonly totalCount: number | null;
  readonly limit: number;
  readonly offset: number;
  readonly nextOffset: number | null;
}

export interface ListFolderPageOptions {
  readonly folderId?: string;
  readonly limit?: number;
  readonly marker?: string;
  readonly signal?: AbortSignal;
}

export interface WalkFolderOptions {
  readonly rootFolderId?: string;
  // Tamaño de cada petición a /folders/{id}/items (1..1000).
  readonly pageSize?: number;
  // 1 = solo hijos directos de la raíz; 2 = un nivel más; sin valor = sin límite.
  readonly maxDepth?: number;
  readonly includeFolders?: boolean;
  readonly signal?: AbortSignal;
}

export interface BoxFileInfo {
  readonly id: string;
  readonly name: string;
  // Box lo documenta como opcional; se solicita explícitamente pero puede ser null.
  readonly sha1: string | null;
  readonly size: number;
  readonly etag: string | null;
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
  readonly contentCreatedAt: Date | null;
  readonly contentModifiedAt: Date | null;
  readonly parentId: string | null;
  readonly versionNumber: number | null;
}

export interface BoxDownload {
  readonly bytes: Uint8Array;
  readonly contentType: string | null;
  readonly fileId: string;
  readonly version: string | null;
}

export interface DownloadOptions {
  readonly version?: string;
  readonly signal?: AbortSignal;
}

export interface BoxVersion {
  readonly id: string;
  readonly sha1: string | null;
  readonly size: number | null;
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
  readonly uploaderDisplayName: string | null;
  readonly versionNumber: string | null;
}

export interface OffsetOptions {
  readonly limit?: number;
  readonly offset?: number;
  readonly signal?: AbortSignal;
}

export interface MetadataOptions {
  // "hydrated" devuelve los valores legibles en lugar de los IDs de plantilla.
  readonly view?: 'hydrated';
  readonly signal?: AbortSignal;
}

export interface BoxMetadataInstance {
  readonly scope: string;
  readonly templateKey: string;
  readonly version: number;
  readonly values: Readonly<Record<string, unknown>>;
}

export type BoxContentType = 'name' | 'description' | 'file_content' | 'comments' | 'tags';

export interface BoxSearchOptions {
  readonly query: string;
  readonly ancestorFolderIds?: readonly string[];
  readonly type?: 'file' | 'folder' | 'web_link';
  readonly contentTypes?: readonly BoxContentType[];
  readonly limit?: number;
  readonly offset?: number;
  readonly fields?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface BoxSearchHit {
  readonly id: string;
  readonly type: BoxItemType;
  readonly name: string;
  readonly sha1: string | null;
  readonly size: number | null;
  readonly parentId: string | null;
  readonly path: string;
}

export interface BoxUploadNewFileInput {
  readonly name: string;
  readonly parentId: string;
  readonly bytes: Uint8Array;
  // RFC 3339. Date y string se validan y normalizan a UTC (ISO).
  readonly contentCreatedAt?: Date | string;
  readonly contentModifiedAt?: Date | string;
  readonly signal?: AbortSignal;
}

export interface BoxUploadedFile {
  readonly id: string;
  readonly name: string;
  readonly sha1: string | null;
  readonly size: number;
  readonly etag: string | null;
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
  readonly contentCreatedAt: Date | null;
  readonly contentModifiedAt: Date | null;
}

export interface BoxClientOptions {
  readonly auth: BoxAuth;
  readonly transport?: HttpTransport;
  readonly apiBase?: string;
  readonly uploadBase?: string;
}

export interface BoxClient {
  readonly authMode: 'token' | 'gateway';
  listFolderPage(options?: ListFolderPageOptions): Promise<BoxMarkerPage<BoxItem>>;
  walkFolder(options?: WalkFolderOptions): AsyncGenerator<BoxItem, void, unknown>;
  getFileInfo(fileId: string, options?: { signal?: AbortSignal }): Promise<BoxFileInfo>;
  downloadFile(fileId: string, options?: DownloadOptions): Promise<BoxDownload>;
  listVersions(fileId: string, options?: OffsetOptions): Promise<BoxOffsetPage<BoxVersion>>;
  listMetadata(fileId: string, options?: MetadataOptions): Promise<readonly BoxMetadataInstance[]>;
  getMetadata(fileId: string, scope: string, templateKey: string, options?: MetadataOptions): Promise<BoxMetadataInstance | null>;
  search(options: BoxSearchOptions): Promise<BoxOffsetPage<BoxSearchHit>>;
  uploadNewFile(input: BoxUploadNewFileInput): Promise<BoxUploadedFile>;
}
