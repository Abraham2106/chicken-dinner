// Rutas de archivos dentro de un Sprite. Se validan en el cliente y en el
// servidor falso: no se permiten `..`, barras inversas ni caracteres de control.

import { BrainHandsError } from './errors.ts';

const SEGMENT = /^[A-Za-z0-9._-]+$/;
const NAME = /^[A-Za-z0-9._-]{1,120}$/;
export const MAX_PATH_BYTES = 1024;

export function safeFileName(value: unknown): string {
  if (typeof value !== 'string' || !NAME.test(value) || value === '.' || value === '..') {
    throw new BrainHandsError('invalid_argument', 'nombre de archivo no válido');
  }
  return value;
}

export function validateFilePath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_BYTES) {
    throw new BrainHandsError('invalid_argument', 'ruta de archivo no válida');
  }
  if (!value.startsWith('/') || value.includes('\0') || value.includes('\\')) {
    throw new BrainHandsError('invalid_argument', 'ruta de archivo no válida');
  }
  const segments = value.slice(1).split('/');
  if (segments.length === 0 || segments.some((segment) => !SEGMENT.test(segment) || segment === '.' || segment === '..')) {
    throw new BrainHandsError('invalid_argument', 'ruta de archivo no válida');
  }
  return value;
}

export function encodeFilePath(path: string): string {
  return encodeURIComponent(validateFilePath(path));
}

// `/workspace/agent.js` -> `/workspace`; útil como `cwd` del exec.
export function parentDirectory(path: string): string {
  const validated = validateFilePath(path);
  const index = validated.lastIndexOf('/');
  return index <= 0 ? '/' : validated.slice(0, index);
}
