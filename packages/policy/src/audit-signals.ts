import type { AuditEntry } from './audit.ts';

export type AuditSignalKind = 'deny-burst' | 'repeated-action' | 'approval-delay' | 'budget-pressure';

export interface AuditSignal {
  kind: AuditSignalKind;
  subject: string;
  firstAt: number;
  lastAt: number;
  count: number;
  entries: AuditEntry[];
}

export interface AuditSignalOptions {
  windowMs?: number;
  denyThreshold?: number;
  repeatThreshold?: number;
  includeEntries?: boolean;
}

export function detectAuditSignals(entries: readonly AuditEntry[], options: AuditSignalOptions = {}): AuditSignal[] {
  const windowMs = options.windowMs ?? 60_000;
  const denyThreshold = options.denyThreshold ?? 5;
  const repeatThreshold = options.repeatThreshold ?? 20;
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError('windowMs debe ser positivo');
  if (!Number.isSafeInteger(denyThreshold) || denyThreshold < 1) throw new RangeError('denyThreshold debe ser positivo');
  if (!Number.isSafeInteger(repeatThreshold) || repeatThreshold < 2) throw new RangeError('repeatThreshold debe ser al menos 2');
  const ordered = [...entries].sort((a, b) => a.at - b.at || a.seq - b.seq);
  const signals: AuditSignal[] = [];
  const groups = new Map<string, AuditEntry[]>();
  for (const entry of ordered) {
    if (entry.outcome === 'deny') {
      const subject = entry.subject.user ?? entry.subject.agent ?? 'anonymous';
      const key = `deny:${subject}`;
      const group = groups.get(key) ?? [];
      group.push(entry);
      while (group.length > 0 && entry.at - (group[0]?.at ?? entry.at) > windowMs) group.shift();
      groups.set(key, group);
      if (group.length === denyThreshold) signals.push(makeSignal('deny-burst', subject, group, options.includeEntries));
    }
    const repeatKey = `repeat:${entry.kind}:${entry.name}`;
    const repeats = groups.get(repeatKey) ?? [];
    repeats.push(entry);
    while (repeats.length > 0 && entry.at - (repeats[0]?.at ?? entry.at) > windowMs) repeats.shift();
    groups.set(repeatKey, repeats);
    if (repeats.length === repeatThreshold) signals.push(makeSignal('repeated-action', `${entry.kind}:${entry.name}`, repeats, options.includeEntries));
    if (entry.stage === 'budget' && entry.outcome === 'deny') {
      signals.push(makeSignal('budget-pressure', entry.subject.user ?? entry.subject.agent ?? 'anonymous', [entry], options.includeEntries));
    }
  }
  return signals.sort((a, b) => a.firstAt - b.firstAt || a.kind.localeCompare(b.kind));
}

function makeSignal(kind: AuditSignalKind, subject: string, entries: AuditEntry[], include: boolean | undefined): AuditSignal {
  return {
    kind,
    subject,
    firstAt: entries[0]?.at ?? 0,
    lastAt: entries[entries.length - 1]?.at ?? 0,
    count: entries.length,
    entries: include === true ? entries.map((entry) => ({ ...entry, subject: { ...entry.subject } })) : [],
  };
}
