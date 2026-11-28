// Utilidades internas: serialización canónica para huellas criptográficas y
// congelación profunda para que las rúbricas y los suites sellados sean inmutables.
// Sin dependencias: solo node:crypto y JavaScript estándar.

import { createHash } from 'node:crypto';
import { EvalsError } from './errors.ts';

/** Serializa con claves ordenadas y sin espacios: la misma entrada da siempre la misma huella. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new EvalsError('invalid_option', 'valor no serializable en la huella');
    return encoded;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  throw new EvalsError('invalid_option', 'tipo no serializable en la huella');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Congela el objeto y todos sus descendientes; devuelve el mismo valor. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EvalsError('invalid_option', `${field} debe ser una cadena no vacía`);
  }
  return value;
}

export function requireFinite(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new EvalsError('invalid_option', `${field} debe ser un número finito`);
  }
  return value;
}

export function requireInteger(value: unknown, field: string, minimum: number): number {
  const number = requireFinite(value, field);
  if (!Number.isInteger(number) || number < minimum) {
    throw new EvalsError('invalid_option', `${field} debe ser un entero ≥ ${minimum}`);
  }
  return number;
}

/** Quita duplicados conservando el orden de aparición. */
export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
