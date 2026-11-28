// Validadores compartidos. Las comprobaciones son estrictas y deterministas:
// un valor ausente, no finito o fuera de rango se convierte en error tipado,
// nunca en un valor por defecto silencioso.

import { LearningLoopError } from './errors.ts';
import type { LearningLoopErrorCode } from './errors.ts';

export function assertNonEmpty(
  value: unknown,
  field: string,
  code: LearningLoopErrorCode = 'invalid_option',
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new LearningLoopError(code, `${field} debe ser una cadena no vacía`);
  }
  return value;
}

export function assertIso(
  value: unknown,
  field: string,
  code: LearningLoopErrorCode = 'invalid_clock',
): string {
  if (typeof value !== 'string') {
    throw new LearningLoopError(code, `${field} debe ser una fecha ISO 8601 UTC con milisegundos`);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new LearningLoopError(code, `${field} debe ser una fecha ISO 8601 UTC con milisegundos`);
  }
  return value;
}

export function assertFiniteNumber(
  value: unknown,
  field: string,
  min: number,
  max: number,
  code: LearningLoopErrorCode = 'invalid_option',
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new LearningLoopError(code, `${field} debe ser un número finito entre ${min} y ${max}`);
  }
  return value;
}

export function assertInteger(
  value: unknown,
  field: string,
  min: number,
  max: number,
  code: LearningLoopErrorCode = 'invalid_option',
): number {
  const number = assertFiniteNumber(value, field, min, max, code);
  if (!Number.isInteger(number)) {
    throw new LearningLoopError(code, `${field} debe ser un entero entre ${min} y ${max}`);
  }
  return number;
}

export function assertBoolean(value: unknown, field: string, code: LearningLoopErrorCode = 'invalid_option'): boolean {
  if (typeof value !== 'boolean') throw new LearningLoopError(code, `${field} debe ser booleano`);
  return value;
}

export function assertStringArray(
  value: unknown,
  field: string,
  code: LearningLoopErrorCode = 'invalid_card',
): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) throw new LearningLoopError(code, `${field} debe ser una lista de cadenas`);
  const result: string[] = [];
  for (const item of value) result.push(assertNonEmpty(item, field, code));
  return Object.freeze(result);
}
