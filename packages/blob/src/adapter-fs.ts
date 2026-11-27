// Adapter filesystem del puerto BlobStore.
// - Cada objeto es un archivo bajo `root`, con la clave como ruta relativa.
// - La metadata (contentType, metadata de usuario, ETag, lastModified) vive en un
//   archivo lateral `<clave>.meta.json`.
// - Escrituras atómicas: se escribe en `<root>/.tmp/<rand>` y luego rename al destino.
// - Protección contra path traversal: la ruta resuelta debe quedar dentro de root.

import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { computeEtag, createBlobStore, type BlobDriver, type RawObject, type RawPutInput } from './core.ts';
import { BlobError, type BlobMeta, type BlobStore, type ListPage } from './port.ts';

export const META_SUFFIX = '.meta.json';
const TMP_DIR = '.tmp';

export interface FsAdapterOptions {
  root: string;
  name?: string;
  now?: () => Date;
}

interface Sidecar {
  etag: string;
  contentType: string | undefined;
  metadata: Record<string, string>;
  lastModified: string;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

// Devuelve la ruta absoluta del objeto o lanza invalid si escapa de root.
export function resolveInside(root: string, key: string): string {
  if (key.endsWith(META_SUFFIX)) {
    throw new BlobError('invalid', `las claves no pueden terminar en ${META_SUFFIX}`);
  }
  if (key.split('/').includes(TMP_DIR)) {
    throw new BlobError('invalid', `la clave no puede usar el directorio reservado ${TMP_DIR}`);
  }
  const target = resolve(root, ...key.split('/'));
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
    throw new BlobError('invalid', 'la clave escapa del directorio raíz');
  }
  return target;
}

async function writeAtomic(path: string, root: string, data: Uint8Array | string): Promise<void> {
  const tmpDir = join(root, TMP_DIR);
  await mkdir(tmpDir, { recursive: true });
  const tmp = join(tmpDir, randomBytes(12).toString('hex'));
  try {
    await writeFile(tmp, data);
    // fsync del archivo temporal antes del rename, para durabilidad ante corte de energía.
    const handle = await open(tmp, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await mkdir(join(path, '..'), { recursive: true });
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw new BlobError('network', `escritura fallida en ${path}`, { cause: error });
  }
}

async function walk(dir: string, base: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === base && entry.name === TMP_DIR) continue;
      await walk(full, base, out);
    } else if (entry.isFile() && !entry.name.endsWith(META_SUFFIX)) {
      out.push(relative(base, full).split(sep).join('/'));
    }
  }
}

export function createFsDriver(options: FsAdapterOptions): BlobDriver {
  const root = resolve(options.root);
  const now = options.now ?? (() => new Date());

  async function readSidecar(key: string): Promise<Sidecar | undefined> {
    try {
      return JSON.parse(await readFile(resolveInside(root, key) + META_SUFFIX, 'utf8')) as Sidecar;
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  }

  return {
    name: options.name ?? 'fs',

    async writeObject(input: RawPutInput): Promise<BlobMeta> {
      const path = resolveInside(root, input.key);
      const etag = computeEtag(input.bytes);
      const lastModified = now();
      const sidecar: Sidecar = {
        etag,
        contentType: input.contentType,
        metadata: input.metadata,
        lastModified: lastModified.toISOString(),
      };
      await writeAtomic(path, root, input.bytes);
      await writeAtomic(path + META_SUFFIX, root, JSON.stringify(sidecar));
      return {
        key: input.key,
        size: input.bytes.byteLength,
        etag,
        contentType: input.contentType,
        metadata: Object.freeze({ ...input.metadata }),
        lastModified,
      };
    },

    async readObject(key, range): Promise<RawObject | undefined> {
      const path = resolveInside(root, key);
      const meta = await this.headObject(key);
      if (meta === undefined) return undefined;
      if (range === undefined) {
        return { meta, bytes: new Uint8Array(await readFile(path)) };
      }
      const handle = await open(path, 'r');
      try {
        const length = range.end - range.start + 1;
        const buf = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buf, 0, length, range.start);
        return { meta, bytes: new Uint8Array(buf.subarray(0, bytesRead)) };
      } finally {
        await handle.close();
      }
    },

    async headObject(key): Promise<BlobMeta | undefined> {
      const path = resolveInside(root, key);
      let info;
      try {
        info = await stat(path);
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
      if (!info.isFile()) return undefined;
      const side = await readSidecar(key);
      // Sin sidecar (archivo puesto a mano) se devuelve metadata mínima con ETag derivado del contenido.
      if (side === undefined) {
        const bytes = await readFile(path);
        return {
          key,
          size: info.size,
          etag: computeEtag(bytes),
          contentType: undefined,
          metadata: Object.freeze({}),
          lastModified: info.mtime,
        };
      }
      return {
        key,
        size: info.size,
        etag: side.etag,
        contentType: side.contentType,
        metadata: Object.freeze({ ...side.metadata }),
        lastModified: new Date(side.lastModified),
      };
    },

    async removeObject(key): Promise<boolean> {
      const path = resolveInside(root, key);
      try {
        await rm(path);
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
      await rm(path + META_SUFFIX, { force: true });
      return true;
    },

    async listObjects({ prefix, delimiter, limit, cursor }): Promise<ListPage> {
      const keys: string[] = [];
      await walk(root, root, keys);
      const items = new Map<string, string | undefined>();
      for (const key of keys) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const at = delimiter === undefined ? -1 : rest.indexOf(delimiter);
        if (at >= 0) {
          const grouped = prefix + rest.slice(0, at + delimiter!.length);
          items.set(grouped, undefined);
        } else {
          items.set(key, key);
        }
      }
      const sorted = [...items.keys()].sort();
      const start = cursor === undefined ? 0 : sorted.findIndex((k) => k > cursor);
      const from = start === -1 ? sorted.length : start;
      const page = sorted.slice(from, from + limit);
      const objects: BlobMeta[] = [];
      const prefixes: string[] = [];
      for (const item of page) {
        if (items.get(item) !== undefined) {
          objects.push((await this.headObject(item))!);
        } else {
          prefixes.push(item);
        }
      }
      const hasMore = from + limit < sorted.length;
      return { objects, prefixes, nextCursor: hasMore ? page[page.length - 1] : undefined };
    },
  };
}

// Store sobre un directorio del disco. Crea root si no existe.
export async function createFsBlobStore(options: FsAdapterOptions): Promise<BlobStore> {
  await mkdir(resolve(options.root), { recursive: true });
  return createBlobStore(createFsDriver(options));
}
