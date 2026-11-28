// Implementaciones inyectables del puerto MemoryStorage: memoria y archivo atómico.
// API oficial de fs: https://nodejs.org/api/fs.html
// API oficial de path: https://nodejs.org/api/path.html

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CuratedMemoryError } from './errors.ts';
import { assertValidState, cloneState } from './schema.ts';
import type { MemoryStorage, StoredState } from './types.ts';

type Task<T> = () => Promise<T>;

function createQueue(): <T>(task: Task<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: Task<T>): Promise<T> => {
    const result = tail.then(task, task);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  const code: unknown = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function createMemoryStorage(initial?: StoredState): MemoryStorage {
  let state: StoredState | null = null;
  if (initial !== undefined) {
    assertValidState(initial);
    state = cloneState(initial);
  }
  const enqueue = createQueue();

  return {
    name: 'memory',
    load(): Promise<StoredState | null> {
      return enqueue(() => Promise.resolve(state === null ? null : cloneState(state)));
    },
    save(next: StoredState): Promise<void> {
      return enqueue(() => {
        assertValidState(next);
        state = cloneState(next);
        return Promise.resolve();
      });
    },
  };
}

export interface AtomicFileStorageOptions {
  readonly path: string;
  readonly rename?: typeof rename;
}

async function removeQuietly(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // Limpieza best-effort: si el archivo ya no existe, nada que limpiar.
  }
}

async function syncDirectory(dir: string): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(dir, 'r');
    await handle.sync();
  } catch (error: unknown) {
    const code = errorCode(error);
    if (
      code === 'EPERM' || code === 'EINVAL' || code === 'ENOTSUP' ||
      code === 'ENOSYS' || code === 'EISDIR'
    ) {
      // Windows y algunos sistemas de archivos no permiten hacer fsync de un
      // directorio. El contenido ya se sincronizó con handle.sync(), así que
      // no soportarlo no cambia la garantía de durabilidad ofrecida aquí.
      return;
    }
    throw error;
  } finally {
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch {
        // El cierre es best-effort tras haber sincronizado el directorio.
      }
    }
  }
}

export function createAtomicFileStorage(options: AtomicFileStorageOptions): MemoryStorage {
  const path = options.path;
  const renameFile = options.rename ?? rename;
  const dir = dirname(path);
  const enqueue = createQueue();
  let directoryReady: Promise<void> | null = null;

  function ensureDirectory(): Promise<void> {
    if (directoryReady === null) {
      const pending = mkdir(dir, { recursive: true }).then(() => undefined, (error: unknown) => {
        directoryReady = null;
        throw new CuratedMemoryError('transport', `No se pudo crear el directorio ${dir}`, { cause: error });
      });
      directoryReady = pending;
    }
    return directoryReady;
  }

  function replaceAtomically(temp: string, backup: string): Promise<void> {
    return (async () => {
      let hasBackup = false;
      try {
        // En Windows rename no sobrescribe un destino existente: se aparta
        // primero a un nombre único y se elimina después de colocar el nuevo.
        await renameFile(path, backup);
        hasBackup = true;
      } catch (error: unknown) {
        if (errorCode(error) !== 'ENOENT') throw error;
      }

      try {
        await renameFile(temp, path);
      } catch (error: unknown) {
        if (hasBackup) {
          try {
            await renameFile(backup, path);
          } catch (restoreError) {
            throw new AggregateError(
              [error, restoreError],
              'Falló el reemplazo del archivo y también la restauración del backup',
            );
          }
        }
        throw error;
      }

      if (hasBackup) await unlink(backup);
    })();
  }

  return {
    name: 'atomic-file',

    load(): Promise<StoredState | null> {
      return enqueue(async () => {
        let text: string;
        try {
          text = await readFile(path, 'utf8');
        } catch (error: unknown) {
          if (errorCode(error) === 'ENOENT') return null;
          throw new CuratedMemoryError('transport', `No se pudo leer el estado desde ${path}`, { cause: error });
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch (error: unknown) {
          throw new CuratedMemoryError('corrupt', `JSON inválido en ${path}`, { cause: error });
        }

        try {
          assertValidState(parsed as StoredState);
        } catch (error: unknown) {
          throw new CuratedMemoryError('corrupt', `Esquema inválido en ${path}`, { cause: error });
        }

        return cloneState(parsed as StoredState);
      });
    },

    save(state: StoredState): Promise<void> {
      return enqueue(async () => {
        assertValidState(state);
        const serialized = `${JSON.stringify(state, null, 2)}\n`;
        const temp = join(dir, `.tmp-${process.pid}-${randomUUID()}`);
        const backup = join(dir, `.bak-${process.pid}-${randomUUID()}`);

        try {
          await ensureDirectory();

          let handle: FileHandle | undefined;
          try {
            handle = await open(temp, 'wx');
            await handle.writeFile(serialized, 'utf8');
            await handle.sync();
          } finally {
            if (handle !== undefined) await handle.close();
          }

          await replaceAtomically(temp, backup);
          await syncDirectory(dir);
        } catch (error: unknown) {
          await removeQuietly(temp);
          throw new CuratedMemoryError('transport', `No se pudo guardar el estado en ${path}`, { cause: error });
        }
      });
    },
  };
}
