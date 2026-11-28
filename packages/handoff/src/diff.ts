// Diff determinista entre dos relevos: qué cambió en el objetivo y el estado
// (LCS sobre líneas) y qué se añadió, quitó o editó en cada lista con id estable.

import { canonicalJson, checksumHandoff } from './codec.ts';
import { HandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import {
  LIMITS,
  type Decision,
  type Evidence,
  type Handoff,
  type HandoffDiff,
  type LineChange,
  type LogEntry,
  type PendingItem,
  type Risk,
  type SectionDelta,
} from './types.ts';

// LCS clásico sobre líneas. Sin dependencias y con tope para no explosar memoria.
export function diffLines(before: string, after: string): readonly LineChange[] {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length > LIMITS.maxDiffLines || b.length > LIMITS.maxDiffLines) {
    throw new HandoffError('invalid_option', `diff excede ${LIMITS.maxDiffLines} líneas`);
  }
  const width = b.length + 1;
  const dp = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1]! + 1
        : Math.max(dp[(i + 1) * width + j]!, dp[i * width + j + 1]!);
    }
  }
  const out: LineChange[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: 'equal', text: a[i]! });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) {
      out.push({ op: 'remove', text: a[i]! });
      i++;
    } else {
      out.push({ op: 'add', text: b[j]! });
      j++;
    }
  }
  while (i < a.length) out.push({ op: 'remove', text: a[i++]! });
  while (j < b.length) out.push({ op: 'add', text: b[j++]! });
  return out;
}

function sectionDelta<T>(
  before: readonly T[],
  after: readonly T[],
  keyOf: (item: T) => string,
): SectionDelta<T> {
  const beforeMap = new Map(before.map((item) => [keyOf(item), item]));
  const afterMap = new Map(after.map((item) => [keyOf(item), item]));
  const added: T[] = [];
  const removed: T[] = [];
  const changed: Array<{ id: string; before: T; after: T }> = [];
  for (const item of after) {
    const key = keyOf(item);
    if (!beforeMap.has(key)) added.push(item);
  }
  for (const item of before) {
    const key = keyOf(item);
    const next = afterMap.get(key);
    if (next === undefined) removed.push(item);
    else if (canonicalJson(item) !== canonicalJson(next)) changed.push({ id: key, before: item, after: next });
  }
  return { added, removed, changed };
}

export function diffHandoffs(beforeValue: unknown, afterValue: unknown): HandoffDiff {
  const before: Handoff = assertHandoff(beforeValue);
  const after: Handoff = assertHandoff(afterValue);
  const logBefore = new Set(before.log.map((e) => `${e.at}\u0000${e.text}`));
  return {
    from: before.id,
    to: after.id,
    objective: diffLines(before.objective, after.objective),
    status: diffLines(before.status.summary, after.status.summary),
    log: after.log.filter((e) => !logBefore.has(`${e.at}\u0000${e.text}`)),
    pending: sectionDelta<PendingItem>(before.pending, after.pending, (item) => item.id),
    decisions: sectionDelta<Decision>(before.decisions, after.decisions, (item) => item.id),
    risks: sectionDelta<Risk>(before.risks, after.risks, (item) => item.id),
    evidence: sectionDelta<Evidence>(before.evidence, after.evidence, (item) => item.path),
    identityChanged: canonicalJson(before.identity) !== canonicalJson(after.identity),
    parentChanged: before.parent !== after.parent,
    checksumBefore: checksumHandoff(before),
    checksumAfter: checksumHandoff(after),
  };
}

function ids<T>(items: readonly T[], keyOf: (item: T) => string): string {
  return items.map(keyOf).join(',') || '-';
}

function lineSummary(lines: readonly LineChange[]): string {
  const out = lines
    .filter((line) => line.op !== 'equal')
    .map((line) => (line.op === 'add' ? `+${line.text}` : `-${line.text}`))
    .join(' ');
  return out === '' ? 'sin cambios' : out;
}

export function formatDiff(diff: HandoffDiff): string {
  return [
    `DIFF ${diff.from} -> ${diff.to}`,
    `GOAL ${lineSummary(diff.objective)}`,
    `STATE ${lineSummary(diff.status)}`,
    `LOG +${diff.log.length}`,
    `PENDING +${ids(diff.pending.added, (i) => i.id)} -${ids(diff.pending.removed, (i) => i.id)} ~${ids(diff.pending.changed, (c) => c.id)}`,
    `DECISIONS +${ids(diff.decisions.added, (i) => i.id)} -${ids(diff.decisions.removed, (i) => i.id)} ~${ids(diff.decisions.changed, (c) => c.id)}`,
    `RISKS +${ids(diff.risks.added, (i) => i.id)} -${ids(diff.risks.removed, (i) => i.id)} ~${ids(diff.risks.changed, (c) => c.id)}`,
    `EVIDENCE +${ids(diff.evidence.added, (i) => i.path)} -${ids(diff.evidence.removed, (i) => i.path)} ~${ids(diff.evidence.changed, (c) => c.id)}`,
    `IDENTITY ${diff.identityChanged ? 'cambió' : 'igual'}`,
    `PARENT ${diff.parentChanged ? 'cambió' : 'igual'}`,
    `SHA1 ${diff.checksumBefore.slice(0, 12)}..${diff.checksumAfter.slice(0, 12)}`,
  ].join('\n');
}
