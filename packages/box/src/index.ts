// API pública de @chicken-dinner/box. Los servidores falsos y transportes de
// prueba están en "@chicken-dinner/box/testing".

export {
  BOX_ERROR_CODES,
  BoxError,
  BoxForbiddenWrite,
  BoxHttpError,
  isBoxError,
  isBoxForbiddenWrite,
  type BoxErrorCode,
  type BoxErrorOptions,
} from './errors.ts';

export { guardRequest, isOverwritePath, pathOf } from './guard.ts';

export {
  BOX_API_BASE,
  BOX_UPLOAD_BASE,
  SPRITES_GATEWAY_BASE,
  bytesOf,
  fetchTransport,
  joinUrl,
  parseJson,
  resolveBases,
  textOf,
  withQuery,
  type BoxAuth,
  type BoxBases,
  type BoxBaseOverrides,
  type HttpMethod,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from './transport.ts';

export { buildMultipart, createBoxClient } from './client.ts';

export type {
  BoxClient,
  BoxClientOptions,
  BoxContentType,
  BoxDownload,
  BoxFileInfo,
  BoxItem,
  BoxItemType,
  BoxMarkerPage,
  BoxMetadataInstance,
  BoxOffsetPage,
  BoxSearchHit,
  BoxUploadNewFileInput,
  BoxUploadedFile,
  BoxVersion,
  DownloadOptions,
  ListFolderPageOptions,
  MetadataOptions,
  OffsetOptions,
  OffsetOptions as BoxOffsetOptions,
  WalkFolderOptions,
  BoxSearchOptions,
} from './types.ts';
