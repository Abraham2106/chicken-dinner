// Límites y valores literales del conector Link Agent Payments.
// Fuente: https://docs.fly.io/sprites/concepts/link-agent-payments
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

// El contexto de la compra debe tener al menos 100 caracteres (los cuenta el CLI de Link).
export const MIN_CONTEXT_LENGTH = 100;

// Límites publicados por Fly: $500 por solicitud, $500 por día, $20.000 por 30 días.
export const MAX_AMOUNT_CENTS = 50_000;
export const DAILY_LIMIT_CENTS = 50_000;
export const THIRTY_DAY_LIMIT_CENTS = 2_000_000;

// El humano tiene 30 minutos para aprobar; la tarjeta deja de funcionar a las 12 h.
export const APPROVAL_WINDOW_MS = 30 * 60 * 1_000;
export const CARD_LIFETIME_MS = 12 * 60 * 60 * 1_000;

// Valores por defecto del sondeo mientras se espera la aprobación humana.
export const DEFAULT_POLL_INTERVAL_MS = 5_000;
export const DEFAULT_APPROVAL_TIMEOUT_MS = APPROVAL_WINDOW_MS;
export const MAX_POLLS = 1_000;

export const CURRENCIES = ['usd', 'cad'] as const;
export type Currency = (typeof CURRENCIES)[number];

// Link Agent Payments solo funciona con cuentas de Link en EE. UU. y Canadá.
export const SUPPORTED_REGIONS = ['us', 'ca'] as const;
export type Region = (typeof SUPPORTED_REGIONS)[number];

export const REQUEST_ID_PREFIX = 'lsrq_';
