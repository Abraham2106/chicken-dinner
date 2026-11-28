// Reloj inyectable. El TTL de las manos y la marca de tiempo de la casa se
// calculan siempre con este puerto, nunca con `Date.now()` directo, para que
// los tests puedan avanzar el tiempo sin dormir.

export interface Clock {
  nowMs(): number;
}

export const systemClock: Clock = {
  nowMs: () => Date.now(),
};
