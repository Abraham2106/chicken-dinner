// Tope de gasto por sesión: unidades menores (bigint) por moneda. Reserva
// antes de pagar, confirma solo al éxito y devuelve la reserva si el pago no
// llega a aceptarse. Es idémpotente por clave de prueba.

import { Http402Error } from './errors.ts';
import { normalizeCurrency } from './money.ts';
import type { BudgetSnapshot, SessionBudget, SpendLimit } from './types.ts';

interface Reservation {
  readonly currency: string;
  readonly amountMinor: bigint;
}

// Acepta tanto la forma con options ({ limits }) como la lista directa que
// usa el contrato reutilizable de test; ambas son la misma configuración.
export function createSessionBudget(
  options: readonly SpendLimit[] | { readonly limits: readonly SpendLimit[] },
): SessionBudget {
  const configured = 'limits' in options ? options.limits : options;
  if (!Array.isArray(configured)) throw new Http402Error('invalid_option', 'se exige una lista de límites');
  const limits = new Map<string, bigint>();
  for (const limit of configured) {
    const currency = normalizeCurrency(limit.currency);
    if (limit.maxMinor < 0n) throw new Http402Error('invalid_option', 'el límite de gasto no puede ser negativo');
    limits.set(currency, limit.maxMinor);
  }
  const spent = new Map<string, bigint>();
  const reserved = new Map<string, Reservation>();
  const committed = new Set<string>();

  function used(currency: string): bigint {
    let total = spent.get(currency) ?? 0n;
    for (const reservation of reserved.values()) {
      if (reservation.currency === currency) total += reservation.amountMinor;
    }
    return total;
  }

  return {
    canSpend(currency, amountMinor) {
      const target = normalizeCurrency(currency);
      const limit = limits.get(target);
      return limit !== undefined && amountMinor >= 0n && used(target) + amountMinor <= limit;
    },
    reserve(key, currency, amountMinor) {
      if (reserved.has(key) || committed.has(key)) return;
      const target = normalizeCurrency(currency);
      const limit = limits.get(target);
      if (limit === undefined || amountMinor < 0n || used(target) + amountMinor > limit) {
        throw new Http402Error('budget_exceeded', `tope de gasto por sesión alcanzado para ${target}`);
      }
      reserved.set(key, { currency: target, amountMinor });
    },
    commit(key) {
      const reservation = reserved.get(key);
      if (reservation === undefined) return;
      spent.set(reservation.currency, (spent.get(reservation.currency) ?? 0n) + reservation.amountMinor);
      reserved.delete(key);
      committed.add(key);
    },
    release(key) {
      reserved.delete(key);
    },
    snapshot(): BudgetSnapshot {
      return {
        limits: [...limits].map(([currency, maxMinor]) => ({ currency, maxMinor })),
        spent: Object.fromEntries([...spent].map(([currency, value]) => [currency, value.toString()])),
        reserved: Object.fromEntries(
          [...reserved].map(([key, value]) => [key, `${value.amountMinor.toString()} ${value.currency}`]),
        ),
      };
    },
  };
}
