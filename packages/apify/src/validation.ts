// Validaciones compartidas entre el cliente real y el fake de testing. Los dos
// implementan el mismo puerto y deben rechazar exactamente las mismas opciones.

import { ApifyError } from './errors.ts';

export function requireId(value: string, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApifyError('invalid_input', `${name} no puede estar vacío`);
  }
  return value;
}

export function requireOffset(value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0) {
    throw new ApifyError('invalid_option', 'offset debe ser entero >= 0');
  }
  return value;
}

export function requireLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ApifyError('invalid_option', `limit debe ser entero entre 1 y ${max}`);
  }
  return value;
}

// waitForFinish de la API acepta segundos (double) entre 0 y 60.
// Referencia: https://docs.apify.com/api/v2/actor-run-get
export function requireWaitForFinish(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0 || value > 60) {
    throw new ApifyError('invalid_option', 'waitForFinish debe estar entre 0 y 60 segundos');
  }
  return value;
}

export function requirePositiveNumber(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value <= 0) {
    throw new ApifyError('invalid_option', `${name} debe ser un número finito > 0`);
  }
  return value;
}

// Un tope de gasto de 0 es válido: prohíbe cualquier cargo.
export function requireNonNegativeNumber(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0) {
    throw new ApifyError('invalid_option', `${name} debe ser un número finito >= 0`);
  }
  return value;
}

export function requireNonNegativeInteger(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 0) {
    throw new ApifyError('invalid_option', `${name} debe ser entero >= 0`);
  }
  return value;
}

// Serializa el input del Actor. Un BigInt o un ciclo no es input válido y se
// reporta como error de entrada, no como una corrida fallida en la API.
export function serializeInput(input: unknown): string {
  try {
    const text = JSON.stringify(input);
    if (text === undefined) throw new Error('input no serializable');
    return text;
  } catch (cause) {
    throw new ApifyError('invalid_input', 'el input del Actor no es JSON serializable', { cause });
  }
}

export function csvList(values: readonly string[] | undefined): string | undefined {
  if (values === undefined) return undefined;
  for (const value of values) {
    if (typeof value !== 'string' || value === '' || value.includes(',')) {
      throw new ApifyError('invalid_option', 'cada campo de la lista debe ser texto sin comas');
    }
  }
  return values.length === 0 ? undefined : values.join(',');
}
