// Utilidades de tiempo con reloj inyectable. Los desplazamientos son en días
// UTC exactos: no hay DST en ISO 8601 con `Z`, así que un "mes" son 30 días.

import { TemporalFactsError } from './errors.ts';
import { assertIso } from './validate.ts';
import type { Clock, ClockInput } from './types.ts';

export const DAY_MS = 86_400_000;

export function shiftIso(iso: string, days: number): string {
  assertIso(iso, 'iso', 'invalid_query');
  if (!Number.isFinite(days)) throw new TemporalFactsError('invalid_query', 'days debe ser un número finito');
  return new Date(Date.parse(iso) + days * DAY_MS).toISOString();
}

/** Lunes de la semana anterior, o 7 días atrás si se prefiere ventana móvil. */
export function weekBefore(iso: string): string {
  return shiftIso(iso, -7);
}

export function monthBefore(iso: string): string {
  return shiftIso(iso, -30);
}

export function asClock(input?: ClockInput): Clock {
  if (input === undefined) return { now: (): string => new Date().toISOString() };
  if (typeof input === 'function') return { now: input };
  if (typeof input === 'object' && input !== null && typeof input.now === 'function') return input;
  throw new TemporalFactsError('invalid_option', 'clock debe ser un objeto con now() o una función');
}

/** Compara instantes ISO ya validados; -1, 0 o 1. */
export function compareIso(a: string, b: string): -1 | 0 | 1 {
  const left = Date.parse(a);
  const right = Date.parse(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
