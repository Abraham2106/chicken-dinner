// Sistema de archivos local para el modo "desde adentro" del Sprite. Las rutas
// /.sprite/checkpoints/vN/<archivo> son de solo lectura; la bitácora se escribe
// en una ruta configurable por el llamador. Errores de I/O siempre tipados.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints

import { mkdir, readFile, appendFile, writeFile, access } from 'node:fs/promises';
import { dirname } from 'node:path';

import { CheckpointError, type FileStore } from './port.ts';

function wrap(path: string, cause: unknown): CheckpointError {
  const code = (cause as { code?: string }).code;
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return new CheckpointError('not_found', `archivo no encontrado: ${path}`, { cause });
  }
  return new CheckpointError('io', `fallo de I/O en ${path}`, { cause });
}

export function createLocalFileStore(): FileStore {
  return {
    async readText(path) {
      try {
        return await readFile(path, 'utf8');
      } catch (cause) {
        throw wrap(path, cause);
      }
    },
    async writeText(path, content) {
      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, content, 'utf8');
      } catch (cause) {
        throw wrap(path, cause);
      }
    },
    async appendText(path, content) {
      try {
        await mkdir(dirname(path), { recursive: true });
        await appendFile(path, content, 'utf8');
      } catch (cause) {
        throw wrap(path, cause);
      }
    },
    async exists(path) {
      try {
        await access(path);
        return true;
      } catch (cause) {
        const code = (cause as { code?: string }).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return false;
        throw wrap(path, cause);
      }
    },
  };
}
