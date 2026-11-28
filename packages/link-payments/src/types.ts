// Puertos y tipos del dominio. Sin I/O: todos los adapters implementan
// SpendRequestExecutor y el cliente de alto nivel solo depende de ese puerto.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import type { Currency, Region } from './constants.ts';

export interface SpendMerchant {
  readonly name: string;
  readonly url: string;
}

export interface CreateSpendRequestInput {
  readonly merchant: SpendMerchant;
  // Dólares enteros convertidos a centavos por el llamador. Entero > 0 y <= 50000.
  readonly amountCents: number;
  readonly currency: Currency;
  // Texto que el humano lee antes de aprobar. Mínimo 100 caracteres.
  readonly context: string;
  // true produce una tarjeta de prueba que no carga dinero. Solo conviene en desarrollo.
  readonly test?: boolean;
  // Región de la cuenta de Link; informativo, no se envía a la API.
  readonly region?: Region;
}

// Estados canónicos. El estado crudo de la API se conserva en `rawStatus`
// porque el contrato HTTP no está documentado campo por campo.
export type SpendStatus =
  | 'pending_approval'
  | 'approved'
  | 'completed'
  | 'declined'
  | 'canceled'
  | 'expired'
  | 'failed'
  | 'unknown';

export interface SingleUseCard {
  readonly number: string;
  readonly cvc: string;
  readonly expMonth: number;
  readonly expYear: number;
  // ISO 8601: 12 horas después de la aprobación, o el valor que devuelva la API.
  readonly expiresAt: string;
  readonly requestId: string;
}

export interface SpendRequest {
  readonly id: string;
  readonly status: SpendStatus;
  readonly rawStatus: string;
  readonly merchant: SpendMerchant;
  readonly amountCents: number;
  readonly currency: Currency;
  readonly context: string;
  readonly test: boolean;
  readonly createdAt: string;
  readonly approvalDeadlineAt: string;
  readonly approvedAt: string | undefined;
  readonly expiresAt: string | undefined;
  readonly card: SingleUseCard | undefined;
}

// Puerto implementado por el ejecutor del gateway y por el ejecutor en memoria.
// Ninguna implementación expone "approve": aprobar es una acción humana en la app de Link.
export interface SpendRequestExecutor {
  readonly name: string;
  create(input: CreateSpendRequestInput): Promise<SpendRequest>;
  retrieve(id: string, options?: { includeCard?: boolean }): Promise<SpendRequest>;
  cancel(id: string): Promise<SpendRequest>;
  list(): Promise<SpendRequest[]>;
}

export interface RetrieveOptions {
  includeCard?: boolean;
}

export interface WaitForApprovalOptions extends RetrieveOptions {
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxPolls?: number;
}

export interface LinkPaymentsOptions {
  executor: SpendRequestExecutor;
  // Reloj inyectable: el vencimiento se calcula con él, no con Date.now() directo.
  clock?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  pollIntervalMs?: number;
  approvalTimeoutMs?: number;
  maxPolls?: number;
  // Límite local adicional; no sustituye los límites de la API.
  ledger?: SpendLedger;
}

export interface SpendLedger {
  // Se llama tras una aprobación. Debe lanzar 'limit_exceeded' si se pasa el cupo.
  record(request: SpendRequest, now: number): void;
  spentInLast(ms: number, now: number): number;
}

export interface LinkPayments {
  readonly name: string;
  create(input: CreateSpendRequestInput): Promise<SpendRequest>;
  retrieve(id: string, options?: RetrieveOptions): Promise<SpendRequest>;
  waitForApproval(id: string, options?: WaitForApprovalOptions): Promise<SpendRequest>;
  // Devuelve la tarjeta o lanza 'card_unavailable'. El llamador decide dónde guardarla.
  getCard(id: string): Promise<SingleUseCard>;
  cancel(id: string): Promise<SpendRequest>;
  list(): Promise<SpendRequest[]>;
}
