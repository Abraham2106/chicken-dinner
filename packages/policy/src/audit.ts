// Auditoría append-only con hash encadenado: cada registro guarda el SHA-256 de su
// contenido y el hash del registro anterior (el génesis es 64 ceros). Modificar, borrar o
// reordenar cualquier registro rompe la cadena y verifyChain lo detecta. El almacenamiento
// es inyectable (AuditSink) y solo expone append y lectura, nunca edición.

import { createHash } from 'node:crypto';
import type { ActionKind, Outcome, Subject } from './types.ts';

export const GENESIS_HASH = '0'.repeat(64);

export type AuditStage = 'policy' | 'network' | 'approval' | 'budget' | 'allowed';

export interface AuditBody {
  seq: number;
  at: number;
  kind: ActionKind;
  name: string;
  subject: Subject;
  outcome: Outcome;
  stage: AuditStage;
  ruleId: string | null;
  reason: string;
  prevHash: string;
}

export interface AuditEntry extends AuditBody {
  hash: string;
}

export interface AuditDraft {
  kind: ActionKind;
  name: string;
  subject: Subject;
  outcome: Outcome;
  stage: AuditStage;
  ruleId: string | null;
  reason: string;
}

export interface AuditSink {
  append(entry: AuditEntry): Promise<void>;
  readAll(): Promise<readonly AuditEntry[]>;
  readPage?(afterSeq: number, limit: number): Promise<AuditEntry[]>;
  verifyStorage?(): Promise<ChainCheck>;
  openHead?(): Promise<{ seq: number; hash: string }>;
}

export type ChainCheck =
  | { ok: true; length: number }
  | { ok: false; index: number; reason: string };

export type AuditErrorCode = 'broken_chain';

export class AuditError extends Error {
  readonly code: AuditErrorCode;

  constructor(code: AuditErrorCode, message: string) {
    super(message);
    this.name = 'AuditError';
    this.code = code;
  }
}

// Serialización determinista: claves ordenadas y valores undefined omitidos.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item: unknown) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`;
}

export function hashBody(body: AuditBody): string {
  return createHash('sha256').update(stableStringify(body)).digest('hex');
}

function bodyOf(entry: AuditEntry): AuditBody {
  return {
    seq: entry.seq,
    at: entry.at,
    kind: entry.kind,
    name: entry.name,
    subject: entry.subject,
    outcome: entry.outcome,
    stage: entry.stage,
    ruleId: entry.ruleId,
    reason: entry.reason,
    prevHash: entry.prevHash,
  };
}

// Recalcula toda la cadena: secuencia contigua, encadenamiento y hash de cada contenido.
export function verifyChain(entries: readonly AuditEntry[]): ChainCheck {
  let previous = GENESIS_HASH;
  for (const [index, entry] of entries.entries()) {
    if (entry.seq !== index + 1) {
      return { ok: false, index, reason: `secuencia esperada ${index + 1}, hallada ${entry.seq}` };
    }
    if (entry.prevHash !== previous) {
      return { ok: false, index, reason: 'prevHash no coincide con el registro anterior' };
    }
    if (hashBody(bodyOf(entry)) !== entry.hash) {
      return { ok: false, index, reason: 'el hash no corresponde al contenido del registro' };
    }
    previous = entry.hash;
  }
  return { ok: true, length: entries.length };
}

export function verifyChainTail(
  entries: readonly AuditEntry[],
  head: { seq: number; hash: string },
): ChainCheck {
  let previous = head.hash;
  for (const [offset, entry] of entries.entries()) {
    const index = head.seq + offset;
    if (entry.seq !== index + 1) return { ok: false, index, reason: `secuencia esperada ${index + 1}, hallada ${entry.seq}` };
    if (entry.prevHash !== previous) return { ok: false, index, reason: 'prevHash no coincide con el registro anterior' };
    if (hashBody(bodyOf(entry)) !== entry.hash) return { ok: false, index, reason: 'el hash no corresponde al contenido del registro' };
    previous = entry.hash;
  }
  return { ok: true, length: head.seq + entries.length };
}

interface Head {
  seq: number;
  hash: string;
}

export class AuditLog {
  private readonly sink: AuditSink;
  private readonly now: () => number;
  private head: Head;
  private tail: Promise<unknown> = Promise.resolve();

  private constructor(sink: AuditSink, now: () => number, head: Head) {
    this.sink = sink;
    this.now = now;
    this.head = head;
  }

  // Abre el log sobre un sink existente. Si la cadena ya está rota, falla en vez de seguir escribiendo.
  static async open(sink: AuditSink, now: () => number = Date.now): Promise<AuditLog> {
    if (sink.openHead !== undefined) {
      const head = await sink.openHead();
      return new AuditLog(sink, now, head);
    }
    const entries = await sink.readAll();
    const check = verifyChain(entries);
    if (!check.ok) {
      throw new AuditError('broken_chain', `cadena de auditoría rota en ${check.index}: ${check.reason}`);
    }
    const last = entries[entries.length - 1];
    const head: Head = last === undefined ? { seq: 0, hash: GENESIS_HASH } : { seq: last.seq, hash: last.hash };
    return new AuditLog(sink, now, head);
  }

  // Las escrituras se serializan para que seq y prevHash nunca se crucen.
  record(draft: AuditDraft): Promise<AuditEntry> {
    // Se copia ya: el llamador puede mutar su borrador antes de que corra la escritura encolada.
    const frozen: AuditDraft = { ...draft, subject: { ...draft.subject } };
    const run = this.tail.then(async (): Promise<AuditEntry> => {
      const body: AuditBody = {
        seq: this.head.seq + 1,
        at: this.now(),
        kind: frozen.kind,
        name: frozen.name,
        subject: frozen.subject,
        outcome: frozen.outcome,
        stage: frozen.stage,
        ruleId: frozen.ruleId,
        reason: frozen.reason,
        prevHash: this.head.hash,
      };
      const entry: AuditEntry = { ...body, hash: hashBody(body) };
      await this.sink.append(entry);
      this.head = { seq: entry.seq, hash: entry.hash };
      return entry;
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  async entries(): Promise<AuditEntry[]> {
    const all = await this.sink.readAll();
    return all.map((entry) => ({ ...entry, subject: { ...entry.subject } }));
  }

  async verify(): Promise<ChainCheck> {
    if (this.sink.verifyStorage !== undefined) return this.sink.verifyStorage();
    return verifyChain(await this.entries());
  }

  async page(afterSeq = 0, limit = 100): Promise<AuditEntry[]> {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new RangeError('afterSeq debe ser no negativo');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) throw new RangeError('limit debe estar entre 1 y 10000');
    const page = this.sink.readPage === undefined
      ? (await this.entries()).filter((entry) => entry.seq > afterSeq).slice(0, limit)
      : await this.sink.readPage(afterSeq, limit);
    return page.map((entry) => ({ ...entry, subject: { ...entry.subject } }));
  }

  async *stream(batchSize = 256): AsyncGenerator<AuditEntry, void, void> {
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 10_000) {
      throw new RangeError('batchSize debe estar entre 1 y 10000');
    }
    let cursor = 0;
    while (true) {
      const batch = await this.page(cursor, batchSize);
      if (batch.length === 0) return;
      for (const entry of batch) {
        yield entry;
        cursor = entry.seq;
      }
      if (batch.length < batchSize) return;
    }
  }
}
