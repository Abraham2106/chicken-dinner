// API pública de @chicken-dinner/blob.
// Puerto: BlobStore y tipos asociados. Adapters: fs, S3-compatible (AWS S3, Tigris, R2) y Box.
// La memoria (fake) está en "@chicken-dinner/blob/testing".

export {
  BlobError,
  isBlobError,
  assertValidKey,
  checkPreconditions,
  etagMatches,
  resolveRange,
  bodyToBytes,
  MAX_KEY_BYTES,
  type BlobBody,
  type BlobErrorCode,
  type BlobMeta,
  type BlobStore,
  type ByteRange,
  type GetOptions,
  type GetResult,
  type ListOptions,
  type ListPage,
  type PutOptions,
  type SignOptions,
} from './port.ts';

export { createBlobStore, computeEtag, type BlobDriver, type RawObject, type RawPutInput, type RawCopyInput } from './core.ts';

export { createFsBlobStore, createFsDriver, resolveInside, META_SUFFIX, type FsAdapterOptions } from './adapter-fs.ts';

export {
  createS3BlobStore,
  createS3Driver,
  objectUrl,
  type S3AdapterOptions,
  type S3Addressing,
} from './adapter-s3.ts';

export {
  createBoxBlobStore,
  createBoxDriver,
  buildMultipart,
  BOX_API_BASE,
  BOX_UPLOAD_BASE,
  SPRITES_GATEWAY_BASE,
  type BoxAdapterOptions,
  type BoxAuth,
} from './adapter-box.ts';

export {
  signHeaderRequest,
  presignUrl,
  uriEncode,
  sha256Hex,
  type AwsCredentials,
  type SignInput,
  type SignedHeaders,
  type PresignInput,
  type SigningScope,
} from './sigv4.ts';

export { fetchTransport, type HttpRequest, type HttpResponse, type HttpTransport } from './transport.ts';

export { parseXml, childText, childrenNamed, XmlParseError, type XmlElement } from './xml.ts';
