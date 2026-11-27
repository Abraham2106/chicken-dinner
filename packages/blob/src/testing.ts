// Adapter en memoria (fake) del puerto BlobStore. Pensado para tests y para
// componer otros módulos sin I/O. Exportado como "@chicken-dinner/blob/testing".

import { computeEtag, createBlobStore, type BlobDriver, type RawObject, type RawPutInput } from './core.ts';
import type { BlobMeta, BlobStore, ListPage } from './port.ts';

export interface FakeOptions {
  // Reloj inyectable para lastModified determinista en tests.
  now?: () => Date;
  name?: string;
}

interface Entry {
  bytes: Uint8Array;
  meta: BlobMeta;
}

export function createFakeDriver(options: FakeOptions = {}): BlobDriver & { readonly size: number } {
  const objects = new Map<string, Entry>();
  const now = options.now ?? (() => new Date());

  return {
    name: options.name ?? 'fake',
    get size() {
      return objects.size;
    },

    async writeObject(input: RawPutInput): Promise<BlobMeta> {
      const meta: BlobMeta = {
        key: input.key,
        size: input.bytes.byteLength,
        etag: computeEtag(input.bytes),
        contentType: input.contentType,
        metadata: Object.freeze({ ...input.metadata }),
        lastModified: now(),
      };
      objects.set(input.key, { bytes: new Uint8Array(input.bytes), meta });
      return meta;
    },

    async readObject(key, range): Promise<RawObject | undefined> {
      const entry = objects.get(key);
      if (entry === undefined) return undefined;
      const bytes = range === undefined
        ? new Uint8Array(entry.bytes)
        : entry.bytes.slice(range.start, range.end + 1);
      return { meta: entry.meta, bytes };
    },

    async headObject(key): Promise<BlobMeta | undefined> {
      return objects.get(key)?.meta;
    },

    async removeObject(key): Promise<boolean> {
      return objects.delete(key);
    },

    async listObjects({ prefix, delimiter, limit, cursor }): Promise<ListPage> {
      // Un "item" es una clave de objeto o un prefijo agrupado. Se paginan items
      // ordenados por clave, así la paginación es estable aunque cambien los hijos.
      const items = new Map<string, { object: BlobMeta | undefined }>();
      for (const [key, entry] of objects) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const at = delimiter === undefined ? -1 : rest.indexOf(delimiter);
        if (at >= 0) {
          const grouped = prefix + rest.slice(0, at + delimiter!.length);
          if (!items.has(grouped)) items.set(grouped, { object: undefined });
        } else {
          items.set(key, { object: entry.meta });
        }
      }
      const sorted = [...items.keys()].sort();
      const start = cursor === undefined ? 0 : sorted.findIndex((k) => k > cursor);
      const from = start === -1 ? sorted.length : start;
      const page = sorted.slice(from, from + limit);
      const objectsOut: BlobMeta[] = [];
      const prefixes: string[] = [];
      for (const item of page) {
        const hit = items.get(item)!;
        if (hit.object !== undefined) objectsOut.push(hit.object);
        else prefixes.push(item);
      }
      const hasMore = from + limit < sorted.length;
      return {
        objects: objectsOut,
        prefixes,
        nextCursor: hasMore ? page[page.length - 1] : undefined,
      };
    },
  };
}

// Store en memoria completo. Úsalo en tests como sustituto de cualquier adapter.
export function createFakeBlobStore(options: FakeOptions = {}): BlobStore & { readonly size: number } {
  const driver = createFakeDriver(options);
  const store = createBlobStore(driver);
  Object.defineProperty(store, 'size', {
    get: () => driver.size,
    enumerable: true,
  });
  return store as BlobStore & { readonly size: number };
}
