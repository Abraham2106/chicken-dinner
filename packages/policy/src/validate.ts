// Validadores manuales de documentos JSON (políticas, presupuestos, acciones).
// Sin librerías: cada error indica la ruta exacta, p. ej. "$.rules[2].when.kind".

import { PolicyError, type Cost, type PolicyErrorCode } from './types.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function fail(code: PolicyErrorCode, path: string, message: string): never {
  throw new PolicyError(code, path, message);
}

export function expectRecord(value: unknown, path: string, code: PolicyErrorCode): Record<string, unknown> {
  if (!isRecord(value)) fail(code, path, 'se esperaba un objeto');
  return value;
}

export function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  code: PolicyErrorCode,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) fail(code, `${path}.${key}`, 'propiedad desconocida');
  }
}

export function expectString(value: unknown, path: string, code: PolicyErrorCode): string {
  if (typeof value !== 'string' || value.trim() === '') fail(code, path, 'se esperaba un texto no vacío');
  return value;
}

export function expectNumber(
  value: unknown,
  path: string,
  code: PolicyErrorCode,
  options: { min?: number; integer?: boolean } = {},
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(code, path, 'se esperaba un número finito');
  if (options.min !== undefined && value < options.min) fail(code, path, `debe ser >= ${options.min}`);
  if (options.integer === true && !Number.isInteger(value)) fail(code, path, 'debe ser un entero');
  return value;
}

export function expectEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
  code: PolicyErrorCode,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(code, path, `debe ser uno de: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function expectPrimitive(value: unknown, path: string, code: PolicyErrorCode): string | number | boolean {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return fail(code, path, 'se esperaba texto, número o booleano');
}

export function parseCost(value: unknown, path: string, code: PolicyErrorCode): Cost {
  const record = expectRecord(value, path, code);
  rejectUnknownKeys(record, ['calls', 'tokens', 'usd'], path, code);
  const cost: Cost = {};
  if (record.calls !== undefined) cost.calls = expectNumber(record.calls, `${path}.calls`, code, { min: 0 });
  if (record.tokens !== undefined) cost.tokens = expectNumber(record.tokens, `${path}.tokens`, code, { min: 0 });
  if (record.usd !== undefined) cost.usd = expectNumber(record.usd, `${path}.usd`, code, { min: 0 });
  return cost;
}

// Acepta un valor suelto o un arreglo no vacío; siempre devuelve arreglo.
export function listOf(value: unknown, path: string, code: PolicyErrorCode): unknown[] {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  if (list.length === 0) fail(code, path, 'la lista no puede estar vacía');
  return list;
}
