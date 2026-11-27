import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CdError } from '../src/errors.ts';
import { backoffDelay, retry } from '../src/retry.ts';
import { abortable, createDeadline, sleep, withTimeout } from '../src/cancel.ts';
import { Mutex, Semaphore } from '../src/concurrency.ts';
import { createManualClock, createFakeSleep, cyclingRandom } from '../src/testing.ts';

describe('backoffDelay', () => {
  it('crece exponencialmente hasta el tope sin jitter', () => {
    const options = { baseDelayMs: 100, maxDelayMs: 500, factor: 2, jitter: 'none' as const, random: () => 0.5 };
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((retryNumber) => backoffDelay(retryNumber, options)),
      [100, 200, 400, 500, 500],
    );
  });

  it('jitter full escala la cota con random', () => {
    const options = { baseDelayMs: 100, maxDelayMs: 1000, factor: 2, jitter: 'full' as const, random: cyclingRandom([0.5]) };
    assert.equal(backoffDelay(3, options), 200);
    assert.throws(() => backoffDelay(0, options), CdError);
  });
});

describe('retry', () => {
  it('reintenta hasta el éxito con esperas inyectadas', async () => {
    const clock = createManualClock(0);
    const fake = createFakeSleep(clock);
    const attempts: number[] = [];
    const value = await retry(
      (attempt) => {
        attempts.push(attempt);
        if (attempt < 3) throw new Error(`fallo ${attempt}`);
        return 'listo';
      },
      { maxAttempts: 5, baseDelayMs: 10, jitter: 'none', sleep: fake.sleep, clock },
    );
    assert.equal(value, 'listo');
    assert.deepEqual(attempts, [1, 2, 3]);
    assert.deepEqual(fake.calls, [10, 20]);
  });

  it('lanza el último error al agotar intentos', async () => {
    const last = new Error('definitivo');
    let count = 0;
    await assert.rejects(
      retry(
        () => {
          count += 1;
          throw count === 2 ? last : new Error('antes');
        },
        { maxAttempts: 2, sleep: async () => undefined },
      ),
      (error: unknown) => error === last,
    );
  });

  it('no reintenta CdError con retryable=false por defecto y sí los marcados', async () => {
    let calls = 0;
    await assert.rejects(
      retry(
        () => {
          calls += 1;
          throw new CdError('config.invalid', 'no');
        },
        { maxAttempts: 4, sleep: async () => undefined },
      ),
      CdError,
    );
    assert.equal(calls, 1);

    calls = 0;
    await assert.rejects(
      retry(
        () => {
          calls += 1;
          throw new CdError('timeout', 'luego', { retryable: true });
        },
        { maxAttempts: 3, baseDelayMs: 0, sleep: async () => undefined },
      ),
    );
    assert.equal(calls, 3);
  });

  it('respeta retryIf, onRetry y maxElapsedMs', async () => {
    const clock = createManualClock(0);
    const fake = createFakeSleep(clock);
    const seen: number[] = [];
    await assert.rejects(
      retry(
        () => {
          throw new Error('x');
        },
        {
          maxAttempts: 10,
          baseDelayMs: 100,
          jitter: 'none',
          maxElapsedMs: 250,
          clock,
          sleep: fake.sleep,
          onRetry: ({ attempt }) => seen.push(attempt),
        },
      ),
    );
    // Esperas 100 y 200: el segundo reintento pasaría de 250 ms, así que se corta antes.
    assert.deepEqual(fake.calls, [100]);
    assert.deepEqual(seen, [1]);

    let calls = 0;
    await assert.rejects(
      retry(
        () => {
          calls += 1;
          throw new Error('no reintentar');
        },
        { retryIf: () => false, sleep: async () => undefined },
      ),
    );
    assert.equal(calls, 1);
  });

  it('se cancela si el signal ya está abortado o se aborta durante la espera', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      retry(() => 1, { signal: controller.signal }),
      (error: unknown) => error instanceof CdError && error.code === 'cancelled',
    );

    const live = new AbortController();
    const pending = retry(
      () => {
        throw new Error('x');
      },
      { maxAttempts: 3, baseDelayMs: 10_000, jitter: 'none', signal: live.signal },
    );
    setTimeout(() => live.abort(), 5);
    await assert.rejects(pending, (error: unknown) => error instanceof CdError && error.code === 'cancelled');
  });

  it('valida opciones', async () => {
    await assert.rejects(retry(() => 1, { maxAttempts: 0 }), CdError);
    await assert.rejects(retry(() => 1, { factor: 0.5 }), CdError);
  });
});

describe('cancelación y plazos', () => {
  it('sleep resuelve y se cancela con signal', async () => {
    await sleep(1);
    const controller = new AbortController();
    const pending = sleep(10_000, controller.signal);
    controller.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof CdError && error.code === 'cancelled');
    await assert.rejects(sleep(-1), (error: unknown) => error instanceof CdError && error.code === 'invalid_argument');
  });

  it('withTimeout rechaza con timeout aunque el trabajo no coopere', async () => {
    await assert.rejects(
      withTimeout(5, () => new Promise<never>(() => undefined)),
      (error: unknown) => error instanceof CdError && error.code === 'timeout',
    );
  });

  it('withTimeout devuelve el resultado y pasa el signal al trabajo', async () => {
    const value = await withTimeout(1000, async (signal) => {
      assert.equal(signal.aborted, false);
      return 42;
    });
    assert.equal(value, 42);
  });

  it('withTimeout propaga la cancelación externa', async () => {
    const external = new AbortController();
    const pending = withTimeout(10_000, (signal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
      , { signal: external.signal });
    external.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof CdError && error.code === 'cancelled');
  });

  it('abortable rechaza al abortarse y deja pasar el resultado normal', async () => {
    const controller = new AbortController();
    assert.equal(await abortable(Promise.resolve('ok'), controller.signal), 'ok');
    const pending = abortable(new Promise(() => undefined), controller.signal);
    controller.abort();
    await assert.rejects(pending, CdError);
  });

  it('createDeadline usa el reloj inyectado', () => {
    const clock = createManualClock(1000);
    const deadline = createDeadline(500, clock);
    assert.equal(deadline.at, 1500);
    assert.equal(deadline.remaining(), 500);
    clock.advance(600);
    assert.equal(deadline.expired(), true);
    assert.equal(deadline.remaining(), 0);
    assert.throws(() => deadline.assertActive(), (error: unknown) => error instanceof CdError && error.code === 'timeout');
  });
});

describe('Semaphore y Mutex', () => {
  it('limita la concurrencia y sirve la cola en orden FIFO', async () => {
    const semaphore = new Semaphore(2);
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    const task = (id: number) =>
      semaphore.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        order.push(id);
        active -= 1;
        return id;
      });
    const results = await Promise.all([1, 2, 3, 4, 5].map(task));
    assert.deepEqual(results, [1, 2, 3, 4, 5]);
    assert.equal(peak, 2);
    assert.deepEqual(order.slice(0, 2).sort(), [1, 2]);
    assert.equal(semaphore.available, 2);
    assert.equal(semaphore.waiting, 0);
  });

  it('release es idempotente y tryAcquire no espera', () => {
    const semaphore = new Semaphore(1);
    const release = semaphore.tryAcquire();
    assert.ok(release);
    assert.equal(semaphore.tryAcquire(), null);
    release();
    release();
    assert.equal(semaphore.available, 1);
    assert.throws(() => new Semaphore(0), CdError);
  });

  it('un waiter cancelado sale de la cola sin consumir permiso', async () => {
    const semaphore = new Semaphore(1);
    const holder = await semaphore.acquire();
    const controller = new AbortController();
    const waiting = semaphore.acquire(controller.signal);
    assert.equal(semaphore.waiting, 1);
    controller.abort();
    await assert.rejects(waiting, (error: unknown) => error instanceof CdError && error.code === 'cancelled');
    assert.equal(semaphore.waiting, 0);
    holder();
    assert.equal(semaphore.available, 1);
  });

  it('un fallo dentro de run libera el permiso', async () => {
    const mutex = new Mutex();
    await assert.rejects(
      mutex.runExclusive(() => {
        throw new Error('boom');
      }),
    );
    assert.equal(mutex.isLocked, false);
    const value = await mutex.runExclusive(() => 'siguiente');
    assert.equal(value, 'siguiente');
  });

  it('mutex serializa las secciones críticas', async () => {
    const mutex = new Mutex();
    const trace: string[] = [];
    await Promise.all(
      ['a', 'b'].map((name) =>
        mutex.runExclusive(async () => {
          trace.push(`${name}-in`);
          await new Promise((resolve) => setTimeout(resolve, 3));
          trace.push(`${name}-out`);
        }),
      ),
    );
    assert.deepEqual(trace, ['a-in', 'a-out', 'b-in', 'b-out']);
  });
});
