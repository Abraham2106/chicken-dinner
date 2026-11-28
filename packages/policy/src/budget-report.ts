import type { BudgetDimension, BudgetSnapshot, Usage } from './budget.ts';

export interface BudgetUtilization {
  ruleId: string;
  key: string;
  dimensions: Record<BudgetDimension, { committed: number; held: number; total: number; limit: number | undefined; ratio: number | undefined }>;
  highestRatio: number;
}

export interface BudgetExposure {
  keys: number;
  committed: Usage;
  held: Usage;
  total: Usage;
}

export function budgetUtilization(
  snapshots: readonly BudgetSnapshot[],
  limits: ReadonlyMap<string, Partial<Usage>> = new Map(),
): BudgetUtilization[] {
  return snapshots.map((snapshot) => {
    const limit = limits.get(snapshot.ruleId) ?? {};
    const dimensions = {} as BudgetUtilization['dimensions'];
    let highestRatio = 0;
    for (const dimension of ['calls', 'tokens', 'usd'] as const) {
      const committed = snapshot.committed[dimension];
      const held = snapshot.held[dimension];
      const total = committed + held;
      const maximum = limit[dimension];
      const ratio = maximum === undefined || maximum === 0 ? undefined : total / maximum;
      if (ratio !== undefined) highestRatio = Math.max(highestRatio, ratio);
      dimensions[dimension] = { committed, held, total, limit: maximum, ratio };
    }
    return { ruleId: snapshot.ruleId, key: snapshot.key, dimensions, highestRatio };
  }).sort((a, b) => b.highestRatio - a.highestRatio || a.ruleId.localeCompare(b.ruleId));
}

export function budgetExposure(snapshots: readonly BudgetSnapshot[]): BudgetExposure {
  const committed: Usage = { calls: 0, tokens: 0, usd: 0 };
  const held: Usage = { calls: 0, tokens: 0, usd: 0 };
  for (const row of snapshots) {
    committed.calls += row.committed.calls;
    committed.tokens += row.committed.tokens;
    committed.usd += row.committed.usd;
    held.calls += row.held.calls;
    held.tokens += row.held.tokens;
    held.usd += row.held.usd;
  }
  return {
    keys: snapshots.length,
    committed,
    held,
    total: { calls: committed.calls + held.calls, tokens: committed.tokens + held.tokens, usd: Math.round((committed.usd + held.usd) * 1e9) / 1e9 },
  };
}

export function budgetWarnings(rows: readonly BudgetUtilization[], threshold = 0.8): BudgetUtilization[] {
  if (!Number.isFinite(threshold) || threshold < 0) throw new RangeError('threshold debe ser no negativo');
  return rows.filter((row) => row.highestRatio >= threshold);
}
export interface BudgetRemaining {
  calls: number | undefined;
  tokens: number | undefined;
  usd: number | undefined;
}

export function budgetRemaining(snapshot: BudgetSnapshot, limit: Partial<Usage>): BudgetRemaining {
  const remaining = (dimension: BudgetDimension): number | undefined => limit[dimension] === undefined
    ? undefined
    : Math.max(0, Math.round((limit[dimension]! - snapshot.committed[dimension] - snapshot.held[dimension]) * 1e9) / 1e9);
  return { calls: remaining('calls'), tokens: remaining('tokens'), usd: remaining('usd') };
}
export function isBudgetExceeded(snapshot: BudgetSnapshot, limit: Partial<Usage>): boolean {
  return (['calls', 'tokens', 'usd'] as const).some((dimension) => {
    const maximum = limit[dimension];
    return maximum !== undefined && snapshot.committed[dimension] + snapshot.held[dimension] > maximum;
  });
}

export function isBudgetAtLimit(snapshot: BudgetSnapshot, limit: Partial<Usage>): boolean {
  return (['calls', 'tokens', 'usd'] as const).some((dimension) => {
    const maximum = limit[dimension];
    return maximum !== undefined && snapshot.committed[dimension] + snapshot.held[dimension] >= maximum;
  });
}
export function budgetHasExposure(snapshot: BudgetSnapshot): boolean {
  return snapshot.committed.calls + snapshot.held.calls > 0
    || snapshot.committed.tokens + snapshot.held.tokens > 0
    || snapshot.committed.usd + snapshot.held.usd > 0;
}
export function budgetRuleIds(snapshots: readonly BudgetSnapshot[]): string[] {
  return [...new Set(snapshots.map((snapshot) => snapshot.ruleId))].sort();
}
export function budgetUtilizationRatio(snapshot: BudgetSnapshot, dimension: BudgetDimension, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) throw new RangeError('limit debe ser positivo');
  return (snapshot.committed[dimension] + snapshot.held[dimension]) / limit;
}
