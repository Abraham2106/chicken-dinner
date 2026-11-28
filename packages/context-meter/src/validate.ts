// Validadores pequeños y compartidos. La intuición nunca se substituye por un
// valor por omisión: una entrada ausente o mal formada produce un error tipado.

import { ContextMeterError, type ContextMeterErrorCode } from './errors.ts';

export function requireText(value: unknown, label: string, code: ContextMeterErrorCode = 'invalid_option'): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContextMeterError(code, `${label} debe ser texto no vacío`);
  }
  return value;
}

export function requireIso(value: unknown, label: string, code: ContextMeterErrorCode = 'invalid_option'): string {
  const text = requireText(value, label, code);
  if (Number.isNaN(Date.parse(text))) {
    throw new ContextMeterError(code, `${label} debe ser una fecha ISO válida`);
  }
  return text;
}

export function requireCount(value: unknown, label: string, code: ContextMeterErrorCode = 'invalid_usage'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new ContextMeterError(code, `${label} debe ser un entero finito >= 0`);
  }
  return value;
}

export function requireAmount(value: unknown, label: string, code: ContextMeterErrorCode = 'invalid_price'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ContextMeterError(code, `${label} debe ser un número finito >= 0`);
  }
  return value;
}

export function requireFraction(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
    throw new ContextMeterError('invalid_option', `${label} debe estar en (0, 1]`);
  }
  return value;
}
