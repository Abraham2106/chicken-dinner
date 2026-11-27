// Contrato público del KV: claves, entradas, versionstamps, transacciones atómicas,
// watch y colas. Los adapters implementan KvDriver (driver.ts); el resto del
// comportamiento vive en store.ts y es común a todos los adapters.

export type KeyPart = string | number | bigint | boolean | Uint8Array;
export type Key = readonly KeyPart[];

// 20 dígitos hexadecimales en minúscula. Como texto de ancho fijo, el orden
// lexicográfico coincide con el orden numérico: son monotónicos.
export type Versionstamp = string;
export const VERSIONSTAMP_PATTERN = /^[0-9a-f]{20}$/;

export interface Entry<T = unknown> {
  readonly key: Key;
  readonly value: T;
  readonly versionstamp: Versionstamp;
}

export interface SetOptions {
  // Tiempo de vida en milisegundos. Sin valor, la entrada no expira.
  readonly expireIn?: number;
}

export type ListSelector =
  | { readonly prefix: Key; readonly start?: never; readonly end?: never }
  | { readonly start: Key; readonly end: Key; readonly prefix?: never };

export interface ListOptions {
  readonly limit?: number;
  readonly reverse?: boolean;
  // Cursor opaco devuelto por KvListing.cursor de una lista previa con el mismo selector.
  readonly cursor?: string;
  // Filas pedidas al adapter por lote (1..1000). Solo afecta al rendimiento.
  readonly batchSize?: number;
}

export interface KvListing<T = unknown> extends AsyncIterable<Entry<T>> {
  // Posición después del último elemento emitido. null cuando la lista se agotó.
  readonly cursor: string | null;
}

export interface Check {
  readonly key: Key;
  // null exige que la clave no exista (o haya expirado).
  readonly versionstamp: Versionstamp | null;
}

export type AtomicResult =
  | { readonly ok: true; readonly versionstamp: Versionstamp }
  | { readonly ok: false; readonly versionstamp: null; readonly failedCheck: number };

export interface AtomicBuilder {
  check(...checks: Check[]): AtomicBuilder;
  set(key: Key, value: unknown, options?: SetOptions): AtomicBuilder;
  delete(key: Key): AtomicBuilder;
  // sum acepta cualquier entero y opera módulo 2^64 (los restas se expresan con operandos negativos).
  sum(key: Key, operand: number | bigint): AtomicBuilder;
  // min y max operan sobre valores u64: el operando debe estar en [0, 2^64).
  min(key: Key, operand: number | bigint): AtomicBuilder;
  max(key: Key, operand: number | bigint): AtomicBuilder;
  commit(): Promise<AtomicResult>;
}

export interface WatchEvent {
  readonly key: Key;
  // null cuando la clave no existe o ha expirado.
  readonly entry: Entry | null;
}

export interface WatchOptions {
  readonly signal?: AbortSignal;
  // Emite el estado actual de cada clave antes de empezar a emitir cambios.
  readonly initial?: boolean;
  readonly pollIntervalMs?: number;
}

export interface EnqueueOptions {
  // Retraso en milisegundos antes de que el mensaje sea entregable.
  readonly delay?: number;
}

export interface QueueContext {
  readonly id: string;
  // Número de intentos fallidos previos (0 en la primera entrega).
  readonly attempt: number;
}

export type QueueHandler = (value: unknown, context: QueueContext) => void | Promise<void>;

export interface QueueOptions {
  // Entregas totales antes de mover el mensaje a la cola de muertos. Por omisión 5.
  readonly maxAttempts?: number;
  // Tiempo que un mensaje reclamado queda reservado. Si el worker muere, vuelve a entregarse.
  readonly leaseMs?: number;
  readonly pollIntervalMs?: number;
  // Backoff entre reintentos, en milisegundos, a partir del número de fallos.
  readonly backoff?: (failures: number) => number;
  readonly signal?: AbortSignal;
  readonly onError?: (error: unknown) => void;
}

export interface QueueListener {
  stop(): Promise<void>;
  readonly done: Promise<void>;
}

export interface KvStore {
  readonly driver: string;
  get<T = unknown>(key: Key): Promise<Entry<T> | null>;
  getMany<T = unknown>(keys: readonly Key[]): Promise<(Entry<T> | null)[]>;
  set(key: Key, value: unknown, options?: SetOptions): Promise<Versionstamp>;
  delete(key: Key): Promise<void>;
  list<T = unknown>(selector: ListSelector, options?: ListOptions): KvListing<T>;
  atomic(): AtomicBuilder;
  watch(keys: readonly Key[], options?: WatchOptions): AsyncIterable<WatchEvent>;
  enqueue(value: unknown, options?: EnqueueOptions): Promise<string>;
  listenQueue(handler: QueueHandler, options?: QueueOptions): QueueListener;
  close(): Promise<void>;
}

// Límites fijos del contrato. Los adapters pueden imponer otros más estrictos.
export const LIMITS = {
  maxKeyBytes: 2048,
  maxValueBytes: 1024 * 1024,
  maxChecks: 128,
  maxMutations: 1000,
  maxListBatch: 1000,
} as const;
