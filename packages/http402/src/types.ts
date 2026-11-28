// Tipos públicos: petición de pago normalizada, prueba de pago y resultado
// del cliente. Ningún tipo guarda secretos en texto plano.

export type PaymentScheme = 'x402' | 'mpp';

export interface PaymentRequest {
  readonly scheme: PaymentScheme;
  readonly schemeName: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly decimals: number;
  readonly payee: string;
  readonly reason: string;
  readonly network: string | null;
  readonly asset: string | null;
  readonly resourceUrl: string;
  readonly offerIndex: number;
}

export interface PaymentProof {
  readonly id: string;
  readonly scheme: PaymentScheme;
  readonly headerName: string;
  readonly headerValue: string;
}

export interface ApprovalContext {
  readonly resourceUrl: string;
  readonly budget: BudgetSnapshot;
}

export type ApprovalFn = (request: PaymentRequest, context: ApprovalContext) => boolean | Promise<boolean>;

export type PayerFn = (request: PaymentRequest) => PaymentProof | Promise<PaymentProof>;

export interface SpendLimit {
  readonly currency: string;
  readonly maxMinor: bigint;
}

export interface BudgetSnapshot {
  readonly limits: readonly SpendLimit[];
  readonly spent: Readonly<Record<string, string>>;
  readonly reserved: Readonly<Record<string, string>>;
}

export interface SessionBudget {
  canSpend(currency: string, amountMinor: bigint): boolean;
  reserve(key: string, currency: string, amountMinor: bigint): void;
  commit(key: string): void;
  release(key: string): void;
  snapshot(): BudgetSnapshot;
}

export interface ParsedChallenge {
  readonly scheme: PaymentScheme;
  readonly requests: readonly PaymentRequest[];
}

export interface ParseOptions {
  readonly targetUrl?: string;
  readonly x402Decimals?: number;
}

export type PaymentOutcome =
  | {
      readonly kind: 'ok';
      readonly status: number;
      readonly body: string;
      readonly paid: boolean;
      readonly proofId: string | null;
    }
  | {
      readonly kind: 'unconfirmed';
      readonly status: number;
      readonly body: string;
      readonly proofId: string;
      readonly guidance: string;
    };
