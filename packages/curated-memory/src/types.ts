// Tipos públicos de la memoria curada: registro, fuentes, estado persistido,
// puertas de entrada/salida y el puerto de almacenamiento.

export const RECORD_KINDS = ['hecho', 'juicio'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const RECORD_STATUSES = ['activa', 'reemplazada', 'deprecada'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const SHA1_PATTERN = /^[0-9a-f]{40}$/;

export interface SourceRef {
  readonly id: string;
  readonly sha1: string;
  readonly label?: string;
}

export interface ReviewDetail {
  readonly sourceId: string;
  readonly expected: string;
  readonly observed: string | null;
}

export interface ReviewMarker {
  readonly reason: string;
  readonly since: string;
  readonly details: readonly ReviewDetail[];
}

export interface MemoryRecord {
  readonly id: string;
  readonly kind: RecordKind;
  readonly statement: string;
  readonly sources: readonly SourceRef[];
  readonly approvedBy: string;
  readonly date: string;
  readonly version: number;
  readonly status: RecordStatus;
  readonly uses: number;
  readonly hits: number;
  readonly review?: ReviewMarker;
  readonly supersedes?: string;
  readonly deprecationReason?: string;
}

export interface DailyLogEntry {
  readonly id: string;
  readonly date: string;
  readonly text: string;
  readonly sources: readonly SourceRef[];
}

export interface StoredState {
  readonly schema: 1;
  readonly dailyLog: readonly DailyLogEntry[];
  readonly records: readonly MemoryRecord[];
}

export const EMPTY_STATE: StoredState = { schema: 1, dailyLog: [], records: [] };

export interface EntryInput {
  readonly kind: RecordKind;
  readonly statement: string;
  readonly sources: readonly SourceRef[];
  readonly approvedBy: string;
  readonly now: string;
}

export interface ExitInput {
  readonly record: MemoryRecord;
  readonly now: string;
}

export type GateResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface EntryGate {
  evaluate(input: EntryInput): Promise<GateResult> | GateResult;
}

export interface ExitGate {
  evaluate(input: ExitInput): Promise<GateResult> | GateResult;
}

export interface MemoryStorage {
  readonly name: string;
  load(): Promise<StoredState | null>;
  save(state: StoredState): Promise<void>;
}
