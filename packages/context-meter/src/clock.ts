// Reloj del sistema, detrás del puerto Clock para poder inyectarlo en tests.

import type { Clock } from './types.ts';

export const systemClock: Clock = {
  now(): string {
    return new Date().toISOString();
  },
};
