// Aritmética monetaria sin coma flotante: los importes viajan en unidades
// menores (bigint) y solo se convierten a texto para la aprobación humana.

import { Http402Error } from './errors.ts';
import type { Http402ErrorCode } from './errors.ts';

export function normalizeCurrency(currency: string): string {
  const value = currency.trim().toUpperCase();
  if (value.length === 0) throw new Http402Error('invalid_challenge', 'moneda vacía en el desafío');
  return value;
}

export function parseMinorAmount(raw: string, code: Http402ErrorCode = 'invalid_challenge'): bigint {
  if (!/^\d+$/.test(raw)) throw new Http402Error(code, 'el importe del desafío no es un entero positivo');
  return BigInt(raw);
}

export function formatAmount(amountMinor: bigint, decimals: number): string {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Http402Error('invalid_option', 'decimales fuera de rango');
  }
  const negative = amountMinor < 0n;
  const digits = (negative ? -amountMinor : amountMinor).toString().padStart(decimals + 1, '0');
  if (decimals === 0) return `${negative ? '-' : ''}${digits}`;
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}
