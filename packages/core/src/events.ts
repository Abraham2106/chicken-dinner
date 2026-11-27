// Event bus tipado por un mapa de eventos. Cada handler se aísla: un handler que
// lanza (o cuyo promise rechaza) no impide que se ejecuten los demás.
//
// Ejemplo de mapa: `type Events = { 'job.done': { id: string }; 'job.failed': { id: string; reason: string } }`.
// Usa `type` (no `interface`) para el mapa: las interfaces no son asignables a Record.

export type EventMap = Record<string, unknown>;

export type EventKey<E extends EventMap> = (keyof E & string) | '*';

/** Sobre que recibe un listener de '*'. */
export type EventEnvelope<E extends EventMap> = {
  [K in keyof E & string]: { readonly type: K; readonly payload: E[K] };
}[keyof E & string];

export type EventListener<E extends EventMap, K extends EventKey<E>> = K extends '*'
  ? (event: EventEnvelope<E>) => unknown
  : K extends keyof E & string
    ? (payload: E[K], type: K) => unknown
    : never;

export interface ListenerFailure {
  readonly type: string;
  readonly error: unknown;
}

export interface EmitReport {
  /** Handlers invocados sin lanzar en el momento de la llamada. */
  readonly delivered: number;
  /** Fallos síncronos de handlers (en emitAsync incluye también los asíncronos). */
  readonly failures: readonly ListenerFailure[];
}

export interface EventBusOptions {
  /** Recibe cada fallo de handler, síncrono o asíncrono. */
  readonly onError?: (failure: ListenerFailure) => void;
}

export type Unsubscribe = () => void;

interface Entry {
  readonly key: string;
  readonly handler: unknown;
  readonly once: boolean;
  readonly invoke: (payload: unknown, type: string) => unknown;
}

export class EventBus<E extends EventMap> {
  private readonly listeners = new Map<string, Entry[]>();
  private readonly onError: ((failure: ListenerFailure) => void) | undefined;

  constructor(options: EventBusOptions = {}) {
    this.onError = options.onError;
  }

  on<K extends EventKey<E>>(type: K, handler: EventListener<E, K>): Unsubscribe {
    return this.add(type, handler, false);
  }

  once<K extends EventKey<E>>(type: K, handler: EventListener<E, K>): Unsubscribe {
    return this.add(type, handler, true);
  }

  /** Quita un handler registrado con on/once. Devuelve true si lo encontró. */
  off<K extends EventKey<E>>(type: K, handler: EventListener<E, K>): boolean {
    const list = this.listeners.get(type);
    if (!list) return false;
    const entry = list.find((candidate) => candidate.handler === handler);
    if (!entry) return false;
    this.removeEntry(entry);
    return true;
  }

  /** Invoca los handlers de `type` y luego los de '*'. Síncrono; los promises rechazados van a onError. */
  emit<K extends keyof E & string>(type: K, payload: E[K]): EmitReport {
    const failures: ListenerFailure[] = [];
    let delivered = 0;
    for (const entry of this.claimTargets(type)) {
      try {
        const result = entry.invoke(payload, type);
        delivered += 1;
        if (isPromiseLike(result)) {
          Promise.resolve(result).then(undefined, (error: unknown) => this.report({ type, error }));
        }
      } catch (error) {
        const failure = { type, error };
        failures.push(failure);
        this.report(failure);
      }
    }
    return { delivered, failures };
  }

  /** Como emit, pero espera a todos los handlers y reporta también sus rechazos. */
  async emitAsync<K extends keyof E & string>(type: K, payload: E[K]): Promise<EmitReport> {
    const failures: ListenerFailure[] = [];
    const pending: Promise<void>[] = [];
    let delivered = 0;
    for (const entry of this.claimTargets(type)) {
      const fail = (error: unknown): void => {
        const failure = { type, error };
        failures.push(failure);
        this.report(failure);
      };
      try {
        const result = entry.invoke(payload, type);
        delivered += 1;
        if (isPromiseLike(result)) {
          pending.push(Promise.resolve(result).then(undefined, fail));
        }
      } catch (error) {
        fail(error);
      }
    }
    await Promise.all(pending);
    return { delivered, failures };
  }

  listenerCount(type?: EventKey<E>): number {
    if (type !== undefined) return this.listeners.get(type)?.length ?? 0;
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }

  /** Quita todos los listeners de un tipo, o de todos si no se indica. */
  clear(type?: EventKey<E>): void {
    if (type === undefined) this.listeners.clear();
    else this.listeners.delete(type);
  }

  private add(type: string, handler: unknown, once: boolean): Unsubscribe {
    if (typeof handler !== 'function') {
      throw new TypeError(`Handler no válido para "${type}"`);
    }
    const fn = handler as (...args: unknown[]) => unknown;
    const entry: Entry = {
      key: type,
      handler,
      once,
      invoke:
        type === '*'
          ? (payload, eventType) => fn({ type: eventType, payload })
          : (payload, eventType) => fn(payload, eventType),
    };
    const list = this.listeners.get(type) ?? [];
    list.push(entry);
    this.listeners.set(type, list);
    return () => this.removeEntry(entry);
  }

  /**
   * Selecciona los listeners a invocar para `type` (y los de '*') y quita los de `once`
   * antes de invocarlos. Trabaja sobre copias: lo añadido durante un emit no se ejecuta en ese emit.
   */
  private claimTargets(type: string): Entry[] {
    const targets = [...(this.listeners.get(type) ?? [])];
    if (type !== '*') targets.push(...(this.listeners.get('*') ?? []));
    for (const entry of targets) {
      if (entry.once) this.removeEntry(entry);
    }
    return targets;
  }

  private removeEntry(entry: Entry): void {
    const list = this.listeners.get(entry.key);
    if (!list) return;
    const index = list.indexOf(entry);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) this.listeners.delete(entry.key);
  }

  private report(failure: ListenerFailure): void {
    this.onError?.(failure);
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}
