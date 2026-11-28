// Utilidades de prueba exportadas como "@chicken-dinner/scorer/testing".
// No abren la red: reloj manual, almacenes en memoria y transportes falsos.

import type { Clock } from './types.ts';
import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';

export { MemoryFailureLedger, MemoryProposalStore } from './memory.ts';

export interface ManualClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

export function createManualClock(start = 1_764_400_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    set(ms: number): void {
      current = ms;
    },
    advance(ms: number): void {
      current += ms;
    },
  };
}

export function fixedTransport(
  handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): HttpTransport {
  return async (request) => handler(request);
}
