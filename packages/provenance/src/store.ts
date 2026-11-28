// Almacenes de tarjetas: uno en memoria y uno en disco con escritura atómica.
// El archivo es NDJSON de entradas encadenadas. Cada append relee y verifica la
// cadena antes de añadir; escribe en un archivo temporal y hace rename, así que
// un proceso que muere a mitad de escritura no deja un almacén a medias. Las
// operaciones se serializan con una cola para que dos appends concurrentes no
// pisen el mismo cabecera. Un archivo corrupto es un error, nunca una lista
// vacía: el único caso legítimo de lista vacía es el archivo aún no creado.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  appendCardChain,
  parseChainNdjson,
  renderChainNdjson,
  verifyChain,
  type ChainAudit,
  type ChainEntry,
} from './chain.ts';
import { ProvenanceError } from './errors.ts';
import type { ProvenanceCard } from './types.ts';

export interface CardStore {
  readonly kind: 'memory' | 'file';
  append(card: ProvenanceCard): Promise<ChainEntry>;
  entries(): Promise<readonly ChainEntry[]>;
  readAll(): Promise<readonly ProvenanceCard[]>;
  verify(): Promise<ChainAudit>;
}

export interface FileCardStore extends CardStore {
  readonly filePath: string;
}

function hasErrnoCode(cause: unknown, code: string): boolean {
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === code;
}

function lastEntry(entries: readonly ChainEntry[]): ChainEntry {
  const entry = entries[entries.length - 1];
  if (entry === undefined) throw new ProvenanceError('storage', 'la cadena quedó vacía tras añadir una tarjeta');
  return entry;
}

export function createMemoryCardStore(): CardStore {
  let current: readonly ChainEntry[] = [];
  return {
    kind: 'memory',
    async append(card: ProvenanceCard): Promise<ChainEntry> {
      const next = appendCardChain(current, card);
      current = next;
      return lastEntry(next);
    },
    async entries(): Promise<readonly ChainEntry[]> {
      return [...current];
    },
    async readAll(): Promise<readonly ProvenanceCard[]> {
      return current.map((entry) => entry.card);
    },
    async verify(): Promise<ChainAudit> {
      return verifyChain(current);
    },
  };
}

export function createFileCardStore(filePath: string): FileCardStore {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new ProvenanceError('invalid_option', 'la ruta del almacén de tarjetas está vacía');
  }
  const path = resolve(filePath);

  let tail: Promise<unknown> = Promise.resolve();
  function run<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function readEntries(): Promise<readonly ChainEntry[]> {
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (cause) {
      if (hasErrnoCode(cause, 'ENOENT')) return [];
      throw new ProvenanceError('storage', 'no se pudo leer el almacén de tarjetas', { cause });
    }
    try {
      return parseChainNdjson(text);
    } catch (cause) {
      throw new ProvenanceError('storage', 'el almacén de tarjetas contiene una cadena corrupta', { cause });
    }
  }

  async function writeEntries(entries: readonly ChainEntry[]): Promise<void> {
    const data = renderChainNdjson(entries);
    try {
      await mkdir(dirname(path), { recursive: true });
    } catch (cause) {
      throw new ProvenanceError('storage', 'no se pudo crear el directorio del almacén', { cause });
    }
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, data, { encoding: 'utf8', flag: 'wx' });
      await rename(temp, path);
    } catch (cause) {
      await unlink(temp).catch(() => undefined);
      throw new ProvenanceError('storage', 'no se pudo escribir el almacén de tarjetas', { cause });
    }
  }

  return {
    kind: 'file',
    filePath: path,
    append(card: ProvenanceCard): Promise<ChainEntry> {
      return run(async () => {
        const current = await readEntries();
        const next = appendCardChain(current, card);
        await writeEntries(next);
        return lastEntry(next);
      });
    },
    entries(): Promise<readonly ChainEntry[]> {
      return run(readEntries);
    },
    readAll(): Promise<readonly ProvenanceCard[]> {
      return run(async () => (await readEntries()).map((entry) => entry.card));
    },
    verify(): Promise<ChainAudit> {
      return run(async () => verifyChain(await readEntries()));
    },
  };
}
