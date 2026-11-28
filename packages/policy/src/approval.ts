// Aprobaciones humanas: cola de solicitudes con TTL, eventos y un resolvedor que pausa una
// acciÃ³n hasta que alguien aprueba o rechaza, o hasta el timeout (en cuyo caso la solicitud
// pasa a "expired"). Una solicitud decidida o vencida no cambia de estado otra vez.

import type { ActionKind, Subject } from './types.ts';
import { DatabaseSync } from 'node:sqlite';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type ApprovalEventType = 'created' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequest {
  id: string;
  kind: ActionKind;
  summary: string;
  subject: Subject;
  requestedAt: number;
  expiresAt: number;
  status: ApprovalStatus;
  decidedAt: number | undefined;
  decidedBy: string | undefined;
  reason: string | undefined;
}

export interface ApprovalEvent {
  type: ApprovalEventType;
  request: ApprovalRequest;
}

export type ApprovalListener = (event: ApprovalEvent) => void;

export type ApprovalErrorCode = 'not_found' | 'not_pending' | 'expired' | 'invalid_ttl';

export class ApprovalError extends Error {
  readonly code: ApprovalErrorCode;

  constructor(code: ApprovalErrorCode, message: string) {
    super(message);
    this.name = 'ApprovalError';
    this.code = code;
  }
}

export interface ApprovalQueueOptions {
  now?: () => number;
  // TTL por omisiÃ³n de cada solicitud: 5 minutos.
  ttlMs?: number;
  newId?: () => string;
  sqlitePath?: string;
}

export interface CreateApprovalInput {
  kind: ActionKind;
  summary: string;
  subject: Subject;
  ttlMs?: number;
}

function snapshot(request: ApprovalRequest): ApprovalRequest {
  return { ...request, subject: { ...request.subject } };
}

export class ApprovalQueue {
  private readonly items = new Map<string, ApprovalRequest>();
  private readonly listeners = new Set<ApprovalListener>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly newId: () => string;
  private readonly db: DatabaseSync | undefined;

  constructor(options: ApprovalQueueOptions = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 5 * 60_000;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.db = options.sqlitePath === undefined ? undefined : new DatabaseSync(options.sqlitePath);
    if (this.db !== undefined) {
      this.db.exec('CREATE TABLE IF NOT EXISTS policy_approvals (id TEXT PRIMARY KEY, request TEXT NOT NULL)');
      for (const row of this.db.prepare('SELECT request FROM policy_approvals').all() as { request: string }[]) {
        const request = JSON.parse(row.request) as ApprovalRequest;
        this.items.set(request.id, request);
      }
    }
    if (!(this.ttlMs > 0)) throw new ApprovalError('invalid_ttl', 'el TTL debe ser positivo');
  }

  create(input: CreateApprovalInput): ApprovalRequest {
    const ttl = input.ttlMs ?? this.ttlMs;
    if (!(ttl > 0)) throw new ApprovalError('invalid_ttl', 'el TTL debe ser positivo');
    const requestedAt = this.now();
    const request: ApprovalRequest = {
      id: this.newId(),
      kind: input.kind,
      summary: input.summary,
      subject: { ...input.subject },
      requestedAt,
      expiresAt: requestedAt + ttl,
      status: 'pending',
      decidedAt: undefined,
      decidedBy: undefined,
      reason: undefined,
    };
    this.items.set(request.id, request);
    this.persist(request);
    this.emit('created', request);
    return snapshot(request);
  }

  get(id: string): ApprovalRequest | undefined {
    const item = this.items.get(id);
    if (item === undefined) return undefined;
    this.refresh(item);
    return snapshot(item);
  }

  list(status?: ApprovalStatus): ApprovalRequest[] {
    const all = [...this.items.values()];
    for (const item of all) this.refresh(item);
    return all
      .filter((item) => status === undefined || item.status === status)
      .map(snapshot);
  }

  approve(id: string, by: string, note?: string): ApprovalRequest {
    return this.decide(id, 'approved', by, note);
  }

  reject(id: string, by: string, reason?: string): ApprovalRequest {
    return this.decide(id, 'rejected', by, reason);
  }

  // Marca como expirada una solicitud pendiente (p. ej. el resolvedor se rindiÃ³). Idempotente.
  expire(id: string): ApprovalRequest {
    const item = this.require(id);
    if (item.status === 'pending') this.close(item, 'expired', undefined, undefined);
    return snapshot(item);
  }

  // Expira las pendientes cuyo TTL ya pasÃ³; devuelve las que expiraron en esta pasada.
  sweep(): ApprovalRequest[] {
    const expired: ApprovalRequest[] = [];
    for (const item of this.items.values()) {
      if (this.refresh(item)) expired.push(snapshot(item));
    }
    return expired;
  }

  subscribe(listener: ApprovalListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private require(id: string): ApprovalRequest {
    const item = this.items.get(id);
    if (item === undefined) throw new ApprovalError('not_found', `solicitud de aprobaciÃ³n no existe: ${id}`);
    return item;
  }

  // Devuelve true si la solicitud pasÃ³ de pendiente a expirada por TTL en esta llamada.
  private refresh(item: ApprovalRequest): boolean {
    if (item.status !== 'pending' || this.now() < item.expiresAt) return false;
    this.close(item, 'expired', undefined, undefined);
    return true;
  }

  private decide(id: string, status: 'approved' | 'rejected', by: string, reason: string | undefined): ApprovalRequest {
    const item = this.require(id);
    this.refresh(item);
    if (item.status === 'expired') throw new ApprovalError('expired', `la solicitud ${id} ya expirÃ³`);
    if (item.status !== 'pending') throw new ApprovalError('not_pending', `la solicitud ${id} ya estÃ¡ ${item.status}`);
    this.close(item, status, by, reason);
    return snapshot(item);
  }

  private close(
    item: ApprovalRequest,
    status: Exclude<ApprovalStatus, 'pending'>,
    by: string | undefined,
    reason: string | undefined,
  ): void {
    item.status = status;
    item.decidedAt = this.now();
    item.decidedBy = by;
    item.reason = reason;
    this.persist(item);
    this.emit(status, item);
  }

  private emit(type: ApprovalEventType, item: ApprovalRequest): void {
    const event: ApprovalEvent = { type, request: snapshot(item) };
    for (const listener of [...this.listeners]) listener(event);
  }

  closeStore(): void { this.db?.close(); }

  private persist(item: ApprovalRequest): void {
    this.db?.prepare('INSERT INTO policy_approvals(id,request) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET request=excluded.request')
      .run(item.id, JSON.stringify(item));
  }
}

export interface AwaitApprovalOptions {
  timeoutMs: number;
}

// Pausa hasta que la solicitud salga de "pending". Al vencer el timeout la expira; si la
// seÃ±al se aborta, la cancela como rechazada. Devuelve el estado final.
export function awaitApproval(
  queue: ApprovalQueue,
  id: string,
  options: AwaitApprovalOptions,
  signal?: AbortSignal,
): Promise<ApprovalRequest> {
  const initial = queue.get(id);
  if (initial === undefined) return Promise.reject(new ApprovalError('not_found', `solicitud no existe: ${id}`));
  if (initial.status !== 'pending') return Promise.resolve(initial);

  return new Promise<ApprovalRequest>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: () => void = () => undefined;
    const onAbort = (): void => {
      try {
        queue.reject(id, 'sistema', 'cancelada por el solicitante');
      } catch {
        // Ya estaba decidida: el listener ya resolviÃ³ la promesa.
      }
    };
    const finish = (request: ApprovalRequest): void => {
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener('abort', onAbort);
      resolve(request);
    };
    unsubscribe = queue.subscribe((event) => {
      if (event.request.id === id && event.type !== 'created' && event.request.status !== 'pending') {
        finish(event.request);
      }
    });
    timer = setTimeout(() => finish(queue.expire(id)), options.timeoutMs);
    if (signal !== undefined) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}
