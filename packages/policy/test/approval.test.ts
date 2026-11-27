import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalError, ApprovalQueue, awaitApproval, type ApprovalEvent } from '../src/approval.ts';
import { createManualClock } from '../src/testing.ts';

function setup(ttlMs = 1000): { queue: ApprovalQueue; clock: ReturnType<typeof createManualClock> } {
  const clock = createManualClock(10_000);
  let counter = 0;
  const queue = new ApprovalQueue({ now: clock.now, ttlMs, newId: () => `req-${++counter}` });
  return { queue, clock };
}

const input = { kind: 'payment.spend' as const, summary: 'pagar 10 USD', subject: { user: 'ana' } };

describe('ApprovalQueue: creación y decisiones', () => {
  it('crea solicitudes pendientes con TTL y devuelve copias', () => {
    const { queue } = setup(500);
    const r = queue.create(input);
    assert.equal(r.id, 'req-1');
    assert.equal(r.status, 'pending');
    assert.equal(r.requestedAt, 10_000);
    assert.equal(r.expiresAt, 10_500);
    assert.equal(r.decidedAt, undefined);
    r.status = 'approved';
    r.subject.user = 'hacker';
    assert.equal(queue.get('req-1')?.status, 'pending');
    assert.equal(queue.get('req-1')?.subject.user, 'ana');
  });

  it('el TTL por solicitud sobrescribe el de la cola', () => {
    const { queue } = setup(500);
    const r = queue.create({ ...input, ttlMs: 2000 });
    assert.equal(r.expiresAt, 12_000);
  });

  it('un TTL no positivo se rechaza en la cola y en la solicitud', () => {
    assert.throws(() => new ApprovalQueue({ ttlMs: 0 }), (e: unknown) => e instanceof ApprovalError && e.code === 'invalid_ttl');
    const { queue } = setup();
    assert.throws(() => queue.create({ ...input, ttlMs: -1 }), (e: unknown) => e instanceof ApprovalError && e.code === 'invalid_ttl');
  });

  it('aprobar y rechazar registran quién decidió, cuándo y por qué', () => {
    const { queue, clock } = setup();
    const a = queue.create(input);
    clock.advance(25);
    const approved = queue.approve(a.id, 'maria', 'ok');
    assert.equal(approved.status, 'approved');
    assert.equal(approved.decidedBy, 'maria');
    assert.equal(approved.decidedAt, 10_025);
    assert.equal(approved.reason, 'ok');

    const b = queue.create(input);
    const rejected = queue.reject(b.id, 'luis', 'demasiado caro');
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.reason, 'demasiado caro');
  });

  it('no se puede decidir dos veces ni una solicitud inexistente', () => {
    const { queue } = setup();
    const r = queue.create(input);
    queue.approve(r.id, 'ana');
    assert.throws(() => queue.reject(r.id, 'luis'), (e: unknown) => e instanceof ApprovalError && e.code === 'not_pending');
    assert.throws(() => queue.approve('nope', 'ana'), (e: unknown) => e instanceof ApprovalError && e.code === 'not_found');
    assert.throws(() => queue.expire('nope'), ApprovalError);
  });

  it('get de un id desconocido devuelve undefined', () => {
    assert.equal(setup().queue.get('x'), undefined);
  });
});

describe('ApprovalQueue: TTL', () => {
  it('una solicitud vencida no puede aprobarse y queda expirada', () => {
    const { queue, clock } = setup(100);
    const r = queue.create(input);
    clock.advance(100);
    assert.throws(() => queue.approve(r.id, 'ana'), (e: unknown) => e instanceof ApprovalError && e.code === 'expired');
    assert.equal(queue.get(r.id)?.status, 'expired');
  });

  it('sweep devuelve las que vencieron y emite el evento expired una sola vez', () => {
    const { queue, clock } = setup(100);
    const events: ApprovalEvent[] = [];
    queue.subscribe((e) => events.push(e));
    queue.create(input);
    queue.create(input);
    const late = queue.create({ ...input, ttlMs: 10_000 });
    clock.advance(150);
    const expired = queue.sweep();
    assert.equal(expired.length, 2);
    assert.equal(queue.sweep().length, 0);
    assert.equal(events.filter((e) => e.type === 'expired').length, 2);
    assert.equal(queue.get(late.id)?.status, 'pending');
  });

  it('list filtra por estado y refresca los vencidos', () => {
    const { queue, clock } = setup(100);
    queue.create(input);
    const b = queue.create(input);
    queue.approve(b.id, 'ana');
    queue.create({ ...input, ttlMs: 9999 });
    clock.advance(200);
    assert.equal(queue.list('pending').length, 1);
    assert.equal(queue.list('expired').length, 1);
    assert.equal(queue.list('approved').length, 1);
    assert.equal(queue.list().length, 3);
  });

  it('expire marca pendientes como expiradas, es idempotente y no toca las decididas', () => {
    const { queue } = setup();
    const r = queue.create(input);
    assert.equal(queue.expire(r.id).status, 'expired');
    assert.equal(queue.expire(r.id).status, 'expired');
    const d = queue.create(input);
    queue.reject(d.id, 'ana');
    assert.equal(queue.expire(d.id).status, 'rejected');
    assert.throws(() => queue.expire('nope'), ApprovalError);
  });
});

describe('ApprovalQueue: eventos', () => {
  it('notifica created, approved y rejected en orden, y se puede desuscribir', () => {
    const { queue } = setup();
    const seen: string[] = [];
    const unsubscribe = queue.subscribe((e) => seen.push(`${e.type}:${e.request.id}`));
    const a = queue.create(input);
    queue.approve(a.id, 'ana');
    const b = queue.create(input);
    unsubscribe();
    queue.reject(b.id, 'ana');
    assert.deepEqual(seen, [`created:${a.id}`, `approved:${a.id}`, `created:${b.id}`]);
  });

  it('el evento lleva una copia del estado en ese momento', () => {
    const { queue } = setup();
    const snapshots: string[] = [];
    queue.subscribe((e) => snapshots.push(e.request.status));
    const r = queue.create(input);
    queue.approve(r.id, 'ana');
    assert.deepEqual(snapshots, ['pending', 'approved']);
  });
});

describe('awaitApproval', () => {
  it('devuelve de inmediato si ya está decidida', async () => {
    const { queue } = setup();
    const r = queue.create(input);
    queue.approve(r.id, 'ana');
    const final = await awaitApproval(queue, r.id, { timeoutMs: 10_000 });
    assert.equal(final.status, 'approved');
  });

  it('se resuelve cuando alguien aprueba mientras espera', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    setTimeout(() => queue.approve(r.id, 'ana', 'adelante'), 5);
    const final = await awaitApproval(queue, r.id, { timeoutMs: 5000 });
    assert.equal(final.status, 'approved');
    assert.equal(final.decidedBy, 'ana');
  });

  it('se resuelve con rechazo', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    setTimeout(() => queue.reject(r.id, 'luis', 'no'), 5);
    const final = await awaitApproval(queue, r.id, { timeoutMs: 5000 });
    assert.equal(final.status, 'rejected');
    assert.equal(final.reason, 'no');
  });

  it('al vencer el timeout expira la solicitud y deja de estar pendiente', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    const started = Date.now();
    const final = await awaitApproval(queue, r.id, { timeoutMs: 20 });
    assert.equal(final.status, 'expired');
    assert.ok(Date.now() - started >= 15);
    assert.throws(() => queue.approve(r.id, 'ana'), (e: unknown) => e instanceof ApprovalError && e.code === 'expired');
  });

  it('abortar la señal cancela la solicitud como rechazada', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);
    const final = await awaitApproval(queue, r.id, { timeoutMs: 5000 }, controller.signal);
    assert.equal(final.status, 'rejected');
    assert.equal(final.decidedBy, 'sistema');
  });

  it('una señal ya abortada rechaza al instante', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    const controller = new AbortController();
    controller.abort();
    const final = await awaitApproval(queue, r.id, { timeoutMs: 5000 }, controller.signal);
    assert.equal(final.status, 'rejected');
  });

  it('una decisión tardía no cambia el resultado ya entregado', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    const r = queue.create(input);
    const final = await awaitApproval(queue, r.id, { timeoutMs: 5 });
    assert.equal(final.status, 'expired');
    assert.throws(() => queue.approve(r.id, 'ana'), ApprovalError);
    assert.equal(queue.get(r.id)?.status, 'expired');
  });

  it('solicitud inexistente: rechaza con not_found', async () => {
    const queue = new ApprovalQueue();
    await assert.rejects(awaitApproval(queue, 'x', { timeoutMs: 10 }), (e: unknown) => e instanceof ApprovalError && e.code === 'not_found');
  });

  it('desuscribe al terminar: el listener no sigue activo tras resolver', async () => {
    const queue = new ApprovalQueue({ ttlMs: 60_000 });
    let listeners = 0;
    queue.subscribe(() => undefined);
    const original = queue.subscribe.bind(queue);
    queue.subscribe = (listener) => {
      listeners++;
      const off = original(listener);
      return () => {
        listeners--;
        off();
      };
    };
    const r = queue.create(input);
    setTimeout(() => queue.approve(r.id, 'ana'), 5);
    await awaitApproval(queue, r.id, { timeoutMs: 5000 });
    assert.equal(listeners, 0);
  });
});
