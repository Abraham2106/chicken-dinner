// Registro de uso por llamada. Cada entrada guarda proveedor, ruta, bytes,
// milisegundos y estado HTTP, además de modo, intentos y request id. Nunca
// guarda tokens: la ruta se almacena sin query string.
// Se exporta a JSON con toJSON() para persistirlo en el disco de un Sprite.

import { GatewayError } from './errors.ts';

export interface UsageRecord {
  readonly provider: string;
  readonly route: string;
  readonly mode: 'gateway' | 'direct';
  readonly bytes: number;
  readonly ms: number;
  readonly status: number;
  readonly ok: boolean;
  readonly attempts: number;
  readonly requestId: string | null;
  readonly at: string;
}

export interface UsageInput extends Omit<UsageRecord, 'at'> {
  readonly at?: string;
}

export class UsageLedger {
  readonly maxRecords: number;
  private records: UsageRecord[] = [];

  constructor(maxRecords = 1_000) {
    if (!Number.isInteger(maxRecords) || maxRecords < 1) {
      throw new GatewayError('invalid', 'maxRecords debe ser un entero >= 1');
    }
    this.maxRecords = maxRecords;
  }

  get entries(): readonly UsageRecord[] {
    return this.records;
  }

  get size(): number {
    return this.records.length;
  }

  record(input: UsageInput): UsageRecord {
    if (input.provider === '') throw new GatewayError('invalid', 'provider no puede estar vacío');
    if (!Number.isInteger(input.bytes) || input.bytes < 0) throw new GatewayError('invalid', 'bytes inválido');
    if (!Number.isInteger(input.ms) || input.ms < 0) throw new GatewayError('invalid', 'ms inválido');
    if (!Number.isInteger(input.status) || input.status < 0) throw new GatewayError('invalid', 'status inválido');
    if (!Number.isInteger(input.attempts) || input.attempts < 1) throw new GatewayError('invalid', 'attempts inválido');
    const record: UsageRecord = {
      provider: input.provider,
      route: input.route,
      mode: input.mode,
      bytes: input.bytes,
      ms: input.ms,
      status: input.status,
      ok: input.ok,
      attempts: input.attempts,
      requestId: input.requestId,
      at: input.at ?? new Date().toISOString(),
    };
    this.records.push(record);
    if (this.records.length > this.maxRecords) this.records.splice(0, this.records.length - this.maxRecords);
    return record;
  }

  toJSON(): UsageRecord[] {
    return this.records.map((record) => ({ ...record }));
  }

  reset(): void {
    this.records = [];
  }
}

export interface UsageBucket {
  calls: number;
  bytes: number;
  ms: number;
}

export interface UsageSummary {
  calls: number;
  ok: number;
  bytes: number;
  ms: number;
  retries: number;
  byProvider: Record<string, UsageBucket>;
  byStatus: Record<string, number>;
}

export function summarizeUsage(records: readonly UsageRecord[]): UsageSummary {
  const summary: UsageSummary = {
    calls: records.length,
    ok: 0,
    bytes: 0,
    ms: 0,
    retries: 0,
    byProvider: {},
    byStatus: {},
  };
  for (const record of records) {
    if (record.ok) summary.ok += 1;
    summary.bytes += record.bytes;
    summary.ms += record.ms;
    summary.retries += Math.max(0, record.attempts - 1);
    const bucket = summary.byProvider[record.provider] ?? { calls: 0, bytes: 0, ms: 0 };
    bucket.calls += 1;
    bucket.bytes += record.bytes;
    bucket.ms += record.ms;
    summary.byProvider[record.provider] = bucket;
    const statusKey = String(record.status);
    summary.byStatus[statusKey] = (summary.byStatus[statusKey] ?? 0) + 1;
  }
  return summary;
}
