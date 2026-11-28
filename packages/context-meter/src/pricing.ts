// Costo calculado desde afuera: ningún precio vive en el paquete. El llamador
// inyecta una PriceTable en USD por millón de tokens; sin precio aplicable se
// lanza missing_price en lugar de devolver cero o un costo inventado.

import { ContextMeterError } from './errors.ts';
import { requireAmount, requireText } from './validate.ts';
import type {
  CostBreakdown,
  CostRow,
  ModelRef,
  PricedModel,
  PricePerMillion,
  PriceTable,
  TokenCounts,
  UsageRecord,
} from './types.ts';
import { MILLION } from './types.ts';

export function assertPrice(value: unknown, label = 'price'): PricePerMillion {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContextMeterError('invalid_price', `${label} debe ser un objeto de precios`);
  }
  const raw = value as Record<string, unknown>;
  return {
    input: requireAmount(raw.input, `${label}.input`),
    output: requireAmount(raw.output, `${label}.output`),
    cacheRead: requireAmount(raw.cacheRead, `${label}.cacheRead`),
    cacheWrite: requireAmount(raw.cacheWrite, `${label}.cacheWrite`),
  };
}

export function roundUsd(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContextMeterError('invalid_price', 'El monto USD debe ser finito');
  }
  return Math.round(value * 1e9) / 1e9;
}

export function calculateCost(tokens: TokenCounts, price: PricePerMillion): number {
  const cost = assertPrice(price);
  const input = requireAmount(tokens?.input, 'tokens.input', 'invalid_usage');
  const output = requireAmount(tokens?.output, 'tokens.output', 'invalid_usage');
  const cacheRead = requireAmount(tokens?.cacheRead, 'tokens.cacheRead', 'invalid_usage');
  const cacheWrite = requireAmount(tokens?.cacheWrite, 'tokens.cacheWrite', 'invalid_usage');
  return roundUsd(
    (input * cost.input + output * cost.output + cacheRead * cost.cacheRead + cacheWrite * cost.cacheWrite) / MILLION,
  );
}

// Tabla estática con precedencia: provider/model exacto, comodín de proveedor,
// comodín de modelo y, por último, el comodín global.
export function createStaticPriceTable(entries: readonly PricedModel[]): PriceTable {
  if (!Array.isArray(entries)) {
    throw new ContextMeterError('invalid_price', 'entries debe ser un arreglo de precios');
  }
  const prices = new Map<string, PricePerMillion>();
  entries.forEach((raw, index) => {
    const at = `entries[${index}]`;
    if (raw === null || typeof raw !== 'object') {
      throw new ContextMeterError('invalid_price', `${at} debe ser un objeto`);
    }
    const provider = requireText(raw.provider, `${at}.provider`);
    const model = requireText(raw.model, `${at}.model`);
    const key = `${provider}|${model}`;
    if (prices.has(key)) {
      throw new ContextMeterError('invalid_price', `${at}: precio duplicado para ${key}`);
    }
    prices.set(key, assertPrice(raw.price, `${at}.price`));
  });

  return {
    lookup(ref: ModelRef): PricePerMillion | null {
      const provider = requireText(ref?.provider, 'ref.provider');
      const model = requireText(ref?.model, 'ref.model');
      const keys = [`${provider}|${model}`, `${provider}|*`, `*|${model}`, `*|*`];
      for (const key of keys) {
        const found = prices.get(key);
        if (found !== undefined) return { ...found };
      }
      return null;
    },
  };
}

function assertPriceTable(prices: PriceTable): void {
  if (prices === null || typeof prices !== 'object' || typeof prices.lookup !== 'function') {
    throw new ContextMeterError('invalid_price', 'La tabla de precios debe implementar lookup(ref)');
  }
}

function byKey(a: CostRow, b: CostRow): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function rows(map: Map<string, CostRow>): CostRow[] {
  return [...map.values()].sort(byKey);
}

function accumulate(map: Map<string, CostRow>, key: string, tokens: number, usd: number): void {
  const current = map.get(key);
  if (current === undefined) {
    map.set(key, { key, operations: 1, tokens, usd });
    return;
  }
  map.set(key, {
    key,
    operations: current.operations + 1,
    tokens: current.tokens + tokens,
    usd: roundUsd(current.usd + usd),
  });
}

/** Costo agregado por corrida, proveedor, modelo y tool desde tokens medidos. */
export function computeCost(records: readonly UsageRecord[], prices: PriceTable): CostBreakdown {
  assertPriceTable(prices);
  const byRun = new Map<string, CostRow>();
  const byProvider = new Map<string, CostRow>();
  const byModel = new Map<string, CostRow>();
  const byTool = new Map<string, CostRow>();
  let total = 0;

  for (const record of records) {
    const ref: ModelRef = { provider: record.provider, model: record.model };
    const price = prices.lookup(ref);
    if (price === null || typeof price !== 'object') {
      throw new ContextMeterError('missing_price', `Sin precio inyectado para ${ref.provider}/${ref.model}`);
    }
    const usd = calculateCost(record.tokens, price);
    const tokens = requireAmount(record.totalTokens, 'record.totalTokens', 'invalid_usage');
    total = roundUsd(total + usd);
    accumulate(byRun, record.runId, tokens, usd);
    accumulate(byProvider, record.provider, tokens, usd);
    accumulate(byModel, `${record.provider}/${record.model}`, tokens, usd);
    accumulate(byTool, record.tool ?? '(sin tool)', tokens, usd);
  }

  return {
    currency: 'USD',
    usd: total,
    byRun: rows(byRun),
    byProvider: rows(byProvider),
    byModel: rows(byModel),
    byTool: rows(byTool),
  };
}
