// Lectura estricta de respuestas JSON: un campo ausente o con el tipo incorrecto
// es un error de parse, nunca un valor inventado (0, "", lista vacía).

import { PineconeError } from './errors.ts';

export function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PineconeError('parse', `${context}: se esperaba un objeto`);
  }
  return value as Record<string, unknown>;
}

export function asString(value: unknown, context: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new PineconeError('parse', `${context}: se esperaba una cadena no vacía`);
  }
  return value;
}

export function optionalString(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  return asString(value, context);
}

export function asFiniteNumber(value: unknown, context: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PineconeError('parse', `${context}: se esperaba un número finito`);
  }
  return value;
}

export function optionalNumber(value: unknown, context: string): number | null {
  if (value === undefined || value === null) return null;
  return asFiniteNumber(value, context);
}

export function asArray(value: unknown, context: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new PineconeError('parse', `${context}: se esperaba una lista`);
  return value as readonly unknown[];
}

export function optionalBoolean(value: unknown, context: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') throw new PineconeError('parse', `${context}: se esperaba un booleano`);
  return value;
}

export function finiteNumberArray(value: unknown, context: string): readonly number[] {
  return asArray(value, context).map((item, index) => asFiniteNumber(item, `${context}[${index}]`));
}
