import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventBus, type EventMap } from '../src/events.ts';

type Events = {
  'job.done': { id: string };
  'job.failed': { id: string; reason: string };
} & EventMap;

describe('EventBus', () => {
  it('entrega payload tipado y el tipo al handler', () => {
    const bus = new EventBus<Events>();
    const seen: string[] = [];
    bus.on('job.done', (payload, type) => seen.push(`${type}:${payload.id}`));
    const report = bus.emit('job.done', { id: 'a' });
    assert.deepEqual(seen, ['job.done:a']);
    assert.equal(report.delivered, 1);
    assert.deepEqual(report.failures, []);
  });

  it('on devuelve un unsubscribe y off quita por referencia', () => {
    const bus = new EventBus<Events>();
    let calls = 0;
    const handler = (): void => {
      calls += 1;
    };
    const unsubscribe = bus.on('job.done', handler);
    bus.emit('job.done', { id: '1' });
    unsubscribe();
    bus.emit('job.done', { id: '2' });
    assert.equal(calls, 1);
    assert.equal(bus.off('job.done', handler), false);
  });

  it('once se invoca una sola vez', () => {
    const bus = new EventBus<Events>();
    let calls = 0;
    bus.once('job.failed', () => {
      calls += 1;
    });
    bus.emit('job.failed', { id: '1', reason: 'x' });
    bus.emit('job.failed', { id: '2', reason: 'y' });
    assert.equal(calls, 1);
    assert.equal(bus.listenerCount('job.failed'), 0);
  });

  it('wildcard recibe sobres con tipo y payload, después de los específicos', () => {
    const bus = new EventBus<Events>();
    const order: string[] = [];
    bus.on('*', (event) => order.push(`*:${event.type}:${JSON.stringify(event.payload)}`));
    bus.on('job.done', () => order.push('specific'));
    bus.emit('job.done', { id: 'z' });
    assert.deepEqual(order, ['specific', '*:job.done:{"id":"z"}']);
  });

  it('aísla handlers que lanzan y reporta el fallo', () => {
    const reported: string[] = [];
    const bus = new EventBus<Events>({ onError: (failure) => reported.push(failure.type) });
    let survivor = 0;
    bus.on('job.done', () => {
      throw new Error('roto');
    });
    bus.on('job.done', () => {
      survivor += 1;
    });
    const report = bus.emit('job.done', { id: 'x' });
    assert.equal(survivor, 1);
    assert.equal(report.delivered, 1);
    assert.equal(report.failures.length, 1);
    assert.deepEqual(reported, ['job.done']);
  });

  it('emit no ejecuta handlers añadidos durante el propio emit', () => {
    const bus = new EventBus<Events>();
    let late = 0;
    bus.on('job.done', () => {
      bus.on('job.done', () => {
        late += 1;
      });
    });
    bus.emit('job.done', { id: '1' });
    assert.equal(late, 0);
    bus.emit('job.done', { id: '2' });
    assert.equal(late, 1);
  });

  it('emitAsync espera promesas y reporta rechazos asíncronos', async () => {
    const bus = new EventBus<Events>();
    const done: string[] = [];
    bus.on('job.done', async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done.push(payload.id);
    });
    bus.on('job.done', async () => {
      throw new Error('async roto');
    });
    const report = await bus.emitAsync('job.done', { id: 'k' });
    assert.deepEqual(done, ['k']);
    assert.equal(report.delivered, 2);
    assert.equal(report.failures.length, 1);
  });

  it('rechaza handlers que no son funciones y limpia listeners', () => {
    const bus = new EventBus<Events>();
    assert.throws(() => bus.on('job.done', 'no' as unknown as () => void), TypeError);
    bus.on('job.done', () => undefined);
    bus.on('*', () => undefined);
    assert.equal(bus.listenerCount(), 2);
    bus.clear('job.done');
    assert.equal(bus.listenerCount(), 1);
    bus.clear();
    assert.equal(bus.listenerCount(), 0);
  });
});
