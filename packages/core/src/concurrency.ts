// Concurrencia cooperativa: semáforo con cola FIFO y mutex (semáforo de un permiso).
// Las esperas pueden cancelarse con AbortSignal; un waiter cancelado sale de la cola
// sin consumir permiso.

import { CdError } from './errors.ts';
import { abortErrorFrom } from './cancel.ts';

/** Libera el permiso. Llamarla más de una vez no tiene efecto. */
export type Release = () => void;

interface Waiter {
  readonly resolve: (release: Release) => void;
  readonly reject: (error: CdError) => void;
  detach: () => void;
}

export class Semaphore {
  readonly capacity: number;
  private free: number;
  private readonly queue: Waiter[] = [];

  constructor(permits: number) {
    if (!Number.isSafeInteger(permits) || permits < 1) {
      throw new CdError('invalid_argument', 'Un semáforo necesita al menos 1 permiso', { details: { permits } });
    }
    this.capacity = permits;
    this.free = permits;
  }

  /** Permisos libres ahora mismo. */
  get available(): number {
    return this.free;
  }

  /** Esperas en cola. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Toma un permiso si hay uno libre; si no, devuelve null sin esperar. */
  tryAcquire(): Release | null {
    if (this.free === 0) return null;
    this.free -= 1;
    return this.releaseOnce();
  }

  /** Espera un permiso. Rechaza con "cancelled" si el signal se aborta antes de obtenerlo. */
  acquire(signal?: AbortSignal): Promise<Release> {
    if (signal?.aborted) return Promise.reject(abortErrorFrom(signal));
    const immediate = this.tryAcquire();
    if (immediate) return Promise.resolve(immediate);

    return new Promise<Release>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        detach: () => undefined,
      };
      if (signal) {
        const onAbort = (): void => {
          this.removeWaiter(waiter);
          reject(abortErrorFrom(signal));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        waiter.detach = () => signal.removeEventListener('abort', onAbort);
      }
      this.queue.push(waiter);
    });
  }

  /** Ejecuta `task` con un permiso y lo libera al terminar, haya éxito o fallo. */
  async run<T>(task: () => T | PromiseLike<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await task();
    } finally {
      release();
    }
  }

  private releaseOnce(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) {
        // El permiso pasa directamente al siguiente en cola: no vuelve a la reserva.
        next.detach();
        next.resolve(this.releaseOnce());
      } else {
        this.free += 1;
      }
    };
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.queue.indexOf(waiter);
    if (index >= 0) this.queue.splice(index, 1);
  }
}

/** Exclusión mutua: un único permiso. */
export class Mutex {
  private readonly semaphore = new Semaphore(1);

  get isLocked(): boolean {
    return this.semaphore.available === 0;
  }

  /** Ejecuta `task` en exclusiva. */
  runExclusive<T>(task: () => T | PromiseLike<T>, signal?: AbortSignal): Promise<T> {
    return this.semaphore.run(task, signal);
  }

  /** Toma el lock manualmente. El caller debe llamar al release devuelto. */
  lock(signal?: AbortSignal): Promise<Release> {
    return this.semaphore.acquire(signal);
  }
}
