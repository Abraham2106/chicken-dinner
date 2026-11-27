// Fakes deterministas para tests y para componer otros módulos sin I/O.
// Exportado como "@chicken-dinner/policy/testing".

import { AuditLog, type AuditEntry, type AuditSink } from './audit.ts';
import { ApprovalQueue } from './approval.ts';
import { createGovernor, type Governor } from './governor.ts';
import { parsePolicy } from './policy.ts';
import type { NetworkPolicy, Resolver } from './network.ts';

export interface ManualClock {
  now(): number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

export interface MemoryAuditSink extends AuditSink {
  readonly size: number;
  // Acceso directo al almacén para simular manipulación en tests de integridad.
  readonly entriesUnsafe: AuditEntry[];
}

export function createMemoryAuditSink(): MemoryAuditSink {
  const entries: AuditEntry[] = [];
  return {
    get size(): number {
      return entries.length;
    },
    get entriesUnsafe(): AuditEntry[] {
      return entries;
    },
    async append(entry: AuditEntry): Promise<void> {
      entries.push({ ...entry, subject: { ...entry.subject } });
    },
    async readAll(): Promise<readonly AuditEntry[]> {
      return entries.map((entry) => ({ ...entry, subject: { ...entry.subject } }));
    },
  };
}

// Resolver DNS de mentira: los hosts fuera de la tabla fallan como NXDOMAIN.
export function createScriptedResolver(table: Record<string, string[]>): Resolver {
  return async (host: string): Promise<string[]> => {
    const answers = table[host];
    if (answers === undefined) throw new Error(`NXDOMAIN: ${host}`);
    return [...answers];
  };
}

export type ApprovalMode = 'manual' | 'approve' | 'reject';

export interface FakeGovernorOptions {
  // Documento de política (objeto JSON ya parseado).
  policy: unknown;
  network?: NetworkPolicy;
  dns?: Record<string, string[]>;
  // manual: el test decide con queue.approve/reject. approve y reject responden al instante.
  approvals?: ApprovalMode;
  approvalTimeoutMs?: number;
  start?: number;
}

export interface FakeGovernor {
  governor: Governor;
  clock: ManualClock;
  queue: ApprovalQueue;
  sink: MemoryAuditSink;
  audit: AuditLog;
}

export async function createFakeGovernor(options: FakeGovernorOptions): Promise<FakeGovernor> {
  const clock = createManualClock(options.start);
  const queue = new ApprovalQueue({ now: clock.now, ttlMs: options.approvalTimeoutMs ?? 60_000 });
  const mode = options.approvals ?? 'manual';
  if (mode !== 'manual') {
    queue.subscribe((event) => {
      if (event.type !== 'created') return;
      if (mode === 'approve') queue.approve(event.request.id, 'operador-fake');
      else queue.reject(event.request.id, 'operador-fake', 'rechazado por la prueba');
    });
  }
  const sink = createMemoryAuditSink();
  const audit = await AuditLog.open(sink, clock.now);
  const governor = createGovernor({
    policy: parsePolicy(options.policy),
    network: options.network === undefined && options.dns === undefined
      ? undefined
      : { policy: options.network, resolver: options.dns === undefined ? undefined : createScriptedResolver(options.dns) },
    approvals: { queue, timeoutMs: options.approvalTimeoutMs ?? 60_000 },
    audit,
    now: clock.now,
  });
  return { governor, clock, queue, sink, audit };
}
