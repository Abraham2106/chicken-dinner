import type { AuditEntry, AuditStage } from './audit.ts';

export interface AuditGroup {
  key: string;
  count: number;
  firstAt: number;
  lastAt: number;
  entries: AuditEntry[];
}

export interface AuditSummary {
  total: number;
  allowed: number;
  denied: number;
  approvalRequired: number;
  byStage: Record<AuditStage, number>;
  byKind: Record<string, number>;
  firstAt: number | undefined;
  lastAt: number | undefined;
}

export interface AuditFilter {
  from?: number;
  to?: number;
  outcomes?: readonly AuditEntry['outcome'][];
  stages?: readonly AuditStage[];
  kinds?: readonly AuditEntry['kind'][];
  user?: string;
  agent?: string;
  name?: (entry: AuditEntry) => boolean;
}

export function filterAudit(entries: readonly AuditEntry[], filter: AuditFilter = {}): AuditEntry[] {
  return entries.filter((entry) =>
    (filter.from === undefined || entry.at >= filter.from)
    && (filter.to === undefined || entry.at <= filter.to)
    && (filter.outcomes === undefined || filter.outcomes.includes(entry.outcome))
    && (filter.stages === undefined || filter.stages.includes(entry.stage))
    && (filter.kinds === undefined || filter.kinds.includes(entry.kind))
    && (filter.user === undefined || entry.subject.user === filter.user)
    && (filter.agent === undefined || entry.subject.agent === filter.agent)
    && (filter.name === undefined || filter.name(entry)),
  );
}

export function summarizeAudit(entries: readonly AuditEntry[]): AuditSummary {
  const byStage: Record<AuditStage, number> = { policy: 0, network: 0, approval: 0, budget: 0, allowed: 0 };
  const byKind: Record<string, number> = {};
  let allowed = 0;
  let denied = 0;
  let approvalRequired = 0;
  let firstAt: number | undefined;
  let lastAt: number | undefined;
  for (const entry of entries) {
    byStage[entry.stage]++;
    byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1;
    if (entry.outcome === 'allow') allowed++;
    else if (entry.outcome === 'deny') denied++;
    else approvalRequired++;
    firstAt = firstAt === undefined ? entry.at : Math.min(firstAt, entry.at);
    lastAt = lastAt === undefined ? entry.at : Math.max(lastAt, entry.at);
  }
  return { total: entries.length, allowed, denied, approvalRequired, byStage, byKind, firstAt, lastAt };
}

export function groupAudit(
  entries: readonly AuditEntry[],
  keyOf: (entry: AuditEntry) => string,
  maximumGroups = 1000,
): AuditGroup[] {
  if (!Number.isSafeInteger(maximumGroups) || maximumGroups < 1) throw new RangeError('maximumGroups debe ser positivo');
  const groups = new Map<string, AuditGroup>();
  for (const entry of entries) {
    const key = keyOf(entry);
    let group = groups.get(key);
    if (group === undefined) {
      if (groups.size >= maximumGroups) throw new RangeError(`más de ${maximumGroups} grupos de auditoría`);
      group = { key, count: 0, firstAt: entry.at, lastAt: entry.at, entries: [] };
      groups.set(key, group);
    }
    group.count++;
    group.firstAt = Math.min(group.firstAt, entry.at);
    group.lastAt = Math.max(group.lastAt, entry.at);
    group.entries.push(entry);
  }
  return [...groups.values()].sort((a, b) => a.firstAt - b.firstAt || a.key.localeCompare(b.key));
}

export function auditBySubject(entries: readonly AuditEntry[], key: 'user' | 'agent' | 'tool' | 'run'): AuditGroup[] {
  return groupAudit(entries, (entry) => entry.subject[key] ?? 'anonymous');
}

export function auditByAction(entries: readonly AuditEntry[]): AuditGroup[] {
  return groupAudit(entries, (entry) => `${entry.kind}:${entry.name}`);
}
