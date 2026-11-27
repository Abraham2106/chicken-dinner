// Duraciones legibles: "250ms", "5m", "1h30m", "1.5h", "2d". Sin espacios.
// Los tokens se suman, así que "1h30m" equivale a "90m". Devuelve milisegundos enteros.

import { CdError } from './errors.ts';
import { err, ok, type Result } from './result.ts';

export const DURATION_UNITS = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
} as const;

export type DurationUnit = keyof typeof DURATION_UNITS;

const TOKEN_SOURCE = '(\\d+(?:\\.\\d+)?)(ms|s|m|h|d)';

export function parseDuration(input: string): Result<number, CdError> {
  if (typeof input !== 'string') {
    return err(new CdError('invalid_duration', 'La duración debe ser texto', { details: { input: typeof input } }));
  }
  const text = input.trim();
  if (text === '') {
    return err(new CdError('invalid_duration', 'La duración está vacía'));
  }

  const token = new RegExp(TOKEN_SOURCE, 'y');
  let total = 0;
  let position = 0;
  while (position < text.length) {
    token.lastIndex = position;
    const match = token.exec(text);
    if (!match) {
      return err(
        new CdError('invalid_duration', `Duración no válida: "${input}"`, {
          details: { input, position },
        }),
      );
    }
    total += Number(match[1]) * DURATION_UNITS[match[2] as DurationUnit];
    position = token.lastIndex;
  }

  const milliseconds = Math.round(total);
  if (!Number.isSafeInteger(milliseconds)) {
    return err(new CdError('invalid_duration', `Duración fuera de rango: "${input}"`, { details: { input } }));
  }
  return ok(milliseconds);
}

/** Inverso de parseDuration. Lanza invalid_argument si `ms` no es un entero no negativo finito. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    throw new CdError('invalid_argument', 'formatDuration requiere milisegundos finitos y no negativos', {
      details: { ms },
    });
  }
  let remaining = Math.round(ms);
  if (remaining === 0) return '0ms';

  let text = '';
  const order: readonly DurationUnit[] = ['d', 'h', 'm', 's', 'ms'];
  for (const unit of order) {
    const size = DURATION_UNITS[unit];
    const quantity = Math.floor(remaining / size);
    if (quantity > 0) {
      text += `${quantity}${unit}`;
      remaining -= quantity * size;
    }
  }
  return text;
}
