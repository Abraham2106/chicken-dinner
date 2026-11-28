// Validadores pequeños y tipados para documentos que llegan como JSON.
// Comparten el error tipado del paquete y never devuelven valores "por defecto"
// silenciosos: un campo ausente o mal tipado es un error, no una denegación.

import { fail, type RoutePolicyErrorCode } from './errors.ts';
import type { AttributeValue } from './types.ts';

export function expectRecord(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(code, path, 'se esperaba un objeto');
  }
  return value as Record<string, unknown>;
}

export function expectString(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
  options: { nonEmpty?: boolean } = {},
): string {
  if (typeof value !== 'string') fail(code, path, 'se esperaba una cadena');
  if (options.nonEmpty === true && value.length === 0) fail(code, path, 'la cadena no puede estar vacía');
  return value;
}

export function expectBoolean(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): boolean {
  if (typeof value !== 'boolean') fail(code, path, 'se esperaba un booleano');
  return value;
}

export function expectInteger(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    fail(code, path, 'se esperaba un entero seguro');
  }
  return value;
}

export function expectArray(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): unknown[] {
  if (!Array.isArray(value)) fail(code, path, 'se esperaba un arreglo');
  return value;
}

export function expectPrimitive(
  value: unknown,
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): AttributeValue {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return fail(code, path, 'se esperaba string, number o boolean');
}

export function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  code: RoutePolicyErrorCode = 'invalid_policy',
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) fail(code, `${path}.${key}`, 'clave desconocida');
  }
}
