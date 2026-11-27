// Reloj inyectable. Todo código que mire el tiempo (deadlines, retry, logger, ids)
// recibe un Clock; el real es systemClock y los tests usan el manual de testing.ts.

export interface Clock {
  /** Milisegundos desde la época Unix. */
  now(): number;
}

export const systemClock: Clock = {
  now: () => Date.now(),
};
