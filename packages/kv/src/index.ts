// API pública de @chicken-dinner/kv. Los fakes y el reloj manual están en
// "@chicken-dinner/kv/testing".

export {
  KV_ERROR_CODES,
  KvError,
  isKvError,
  type KvErrorCode,
  type KvErrorOptions,
} from './errors.ts';

export {
  LIMITS,
  VERSIONSTAMP_PATTERN,
  type AtomicBuilder,
  type AtomicResult,
  type Check,
  type Entry,
  type EnqueueOptions,
  type Key,
  type KeyPart,
  type KvListing,
  type KvStore,
  type ListOptions,
  type ListSelector,
  type QueueContext,
  type QueueHandler,
  type QueueListener,
  type QueueOptions,
  type SetOptions,
  type Versionstamp,
  type WatchEvent,
  type WatchOptions,
} from './types.ts';

export { decodeKey, encodeKey, keyAfter, prefixRange, type KeyRange } from './keys.ts';
export { CODEC_VERSION, decodeValue, encodeValue } from './value.ts';
export { createKvStore, type KvStoreOptions } from './store.ts';
export { QUEUE_PREFIX } from './queue.ts';
export type { DriverFeatures, KvDriver, ScanRange, ScanRow } from './driver.ts';
export { SPRITES_GATEWAY_BASE, fetchTransport, resolveEndpoint, type HttpRequest, type HttpResponse, type HttpTransport, type RemoteAuth, type RemoteEndpoint } from './transport.ts';
export { SqliteDriver, SQLITE_MIGRATIONS, openSqliteKv, type Migration, type SqliteDriverOptions } from './adapters/sqlite.ts';
