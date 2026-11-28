// Cupos locales adicionales. No sustituyen a los límites de Link ($500 por
// solicitud/día y $20.000 por 30 días): el servidor es la autoridad. Sirven para
// que un agente no acumule aprobaciones que luego serán rechazadas.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { DAILY_LIMIT_CENTS, THIRTY_DAY_LIMIT_CENTS } from './constants.ts';
import { LinkPaymentsError } from './errors.ts';
import type { SpendLedger, SpendRequest } from './types.ts';

export interface SpendLedgerOptions {
  dailyLimitCents?: number;
  thirtyDayLimitCents?: number;
}

export function createSpendLedger(options: SpendLedgerOptions = {}): SpendLedger {
  const dailyLimit = options.dailyLimitCents ?? DAILY_LIMIT_CENTS;
  const thirtyDayLimit = options.thirtyDayLimitCents ?? THIRTY_DAY_LIMIT_CENTS;
  const day = 24 * 60 * 60 * 1_000;
  const thirtyDays = 30 * day;
  const entries: Array<{ at: number; cents: number }> = [];

  function spentInLast(ms: number, now: number): number {
    return entries.filter((entry) => now - entry.at >= 0 && now - entry.at < ms).reduce((sum, entry) => sum + entry.cents, 0);
  }

  return {
    spentInLast,

    record(request: SpendRequest, now: number): void {
      if (request.test) return;
      if (request.status !== 'approved' && request.status !== 'completed') return;
      const entry = { at: now, cents: request.amountCents };
      entries.push(entry);
      if (spentInLast(day, now) > dailyLimit || spentInLast(thirtyDays, now) > thirtyDayLimit) {
        entries.splice(entries.indexOf(entry), 1);
        throw new LinkPaymentsError(
          'limit_exceeded',
          'la aprobación supera el cupo local; no se usará la tarjeta',
        );
      }
    },
  };
}
