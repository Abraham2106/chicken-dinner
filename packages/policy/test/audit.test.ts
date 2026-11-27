import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AuditError,
  AuditLog,
  GENESIS_HASH,
  hashBody,
  stableStringify,
  verifyChain,
  type AuditDraft,
  type AuditEntry,
  type AuditSink,
} from '../src/audit.ts';
import { createManualClock, createMemoryAuditSink, type MemoryAuditSink } from '../src/testing.ts';

const draft: AuditDraft = {
  kind: 'llm.call',
  name: 'gpt-4o',
  subject: { user: 'ana' },
  outcome: 'allow',
  stage: 'allowed',
  ruleId: 'ok',
  reason: 'permitido',
};

async function openWith(sink: AuditSink, start = 0): Promise<AuditLog> {
  return AuditLog.open(sink, createManualClock(start).now);
}

async function filled(count: number): Promise<{ log: AuditLog; sink: MemoryAuditSink }> {
  const sink = createMemoryAuditSink();
  const log = await openWith(sink, 1000);
  for (let i = 0; i < count; i++) await log.record({ ...draft, reason: `r${i}` });
  return { log, sink };
}

describe('stableStringify y hashBody', () => {
  it('ordena claves de forma determinista y omite undefined', () => {
    assert.equal(stableStringify({ b: 1, a: { d: 2, c: [1, 'x'] } }), '{"a":{"c":[1,"x"],"d":2},"b":1}');
    assert.equal(stableStringify({ a: undefined, b: null }), '{"b":null}');
    assert.equal(stableStringify([undefined, 'x']), '[null,"x"]');
    assert.equal(stableStringify(undefined), 'null');
  });

  it('el hash no depende del orden de las claves y cambia con cualquier campo', () => {
    const body = {
      seq: 1, at: 5, kind: 'net.fetch' as const, name: 'https://a', subject: { user: 'u' },
      outcome: 'deny' as const, stage: 'network' as const, ruleId: null, reason: 'x', prevHash: GENESIS_HASH,
    };
    const reordered = {
      reason: 'x', prevHash: GENESIS_HASH, ruleId: null, stage: 'network' as const, outcome: 'deny' as const,
      subject: { user: 'u' }, name: 'https://a', kind: 'net.fetch' as const, at: 5, seq: 1,
    };
    assert.equal(hashBody(body), hashBody(reordered));
    assert.notEqual(hashBody(body), hashBody({ ...body, reason: 'y' }));
    assert.notEqual(hashBody(body), hashBody({ ...body, at: 6 }));
    assert.notEqual(hashBody(body), hashBody({ ...body, subject: { user: 'v' } }));
    assert.equal(hashBody(body).length, 64);
  });
});

describe('AuditLog: encadenamiento', () => {
  it('el primer registro encadena con el génesis y cada uno apunta al anterior', async () => {
    const { log, sink } = await filled(3);
    const [a, b, c] = sink.entriesUnsafe;
    assert.ok(a && b && c);
    assert.equal(a.seq, 1);
    assert.equal(a.prevHash, GENESIS_HASH);
    assert.equal(b.prevHash, a.hash);
    assert.equal(c.prevHash, b.hash);
    assert.equal(a.at, 1000);
    assert.deepEqual((await log.verify()), { ok: true, length: 3 });
  });

  it('guarda el contenido del borrador y copia el sujeto', async () => {
    const sink = createMemoryAuditSink();
    const log = await openWith(sink);
    const subject = { user: 'ana' };
    const entry = await log.record({ ...draft, subject });
    subject.user = 'otro';
    assert.equal(entry.subject.user, 'ana');
    assert.equal(entry.ruleId, 'ok');
    assert.equal(entry.outcome, 'allow');
    assert.equal(entry.stage, 'allowed');
  });

  it('las escrituras concurrentes quedan en orden y con cadena íntegra', async () => {
    const { log } = await filled(0);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => log.record({ ...draft, reason: `c${i}` })));
    assert.deepEqual(results.map((e) => e.seq), Array.from({ length: 25 }, (_, i) => i + 1));
    assert.deepEqual(await log.verify(), { ok: true, length: 25 });
  });

  it('entries devuelve copias: mutarlas no altera el almacén', async () => {
    const { log, sink } = await filled(1);
    const [copy] = await log.entries();
    assert.ok(copy);
    copy.reason = 'manipulado';
    copy.subject.user = 'x';
    assert.equal(sink.entriesUnsafe[0]?.reason, 'r0');
    assert.deepEqual(await log.verify(), { ok: true, length: 1 });
  });
});

describe('verifyChain: detección de manipulación', () => {
  it('cadena vacía es válida', () => {
    assert.deepEqual(verifyChain([]), { ok: true, length: 0 });
  });

  it('detecta un contenido alterado', async () => {
    const { sink } = await filled(3);
    const entry = sink.entriesUnsafe[1];
    assert.ok(entry);
    entry.reason = 'alterado';
    const check = verifyChain(sink.entriesUnsafe);
    assert.equal(check.ok, false);
    assert.equal(check.ok ? -1 : check.index, 1);
    assert.match(check.ok ? '' : check.reason, /hash no corresponde/);
  });

  it('detecta un registro borrado del medio por la secuencia', async () => {
    const { sink } = await filled(3);
    sink.entriesUnsafe.splice(1, 1);
    const check = verifyChain(sink.entriesUnsafe);
    assert.equal(check.ok, false);
    assert.match(check.ok ? '' : check.reason, /secuencia esperada 2, hallada 3/);
  });

  it('detecta un reordenamiento', async () => {
    const { sink } = await filled(3);
    const list = sink.entriesUnsafe;
    [list[0], list[1]] = [list[1] as AuditEntry, list[0] as AuditEntry];
    assert.equal(verifyChain(list).ok, false);
  });

  it('detecta un prevHash falso aunque el hash del registro se recalcule', async () => {
    const { sink } = await filled(2);
    const second = sink.entriesUnsafe[1];
    assert.ok(second);
    second.prevHash = GENESIS_HASH;
    const check = verifyChain(sink.entriesUnsafe);
    assert.equal(check.ok, false);
    assert.match(check.ok ? '' : check.reason, /prevHash/);
  });

  it('recalcular el hash tras editar no basta: el siguiente eslabón lo delata', async () => {
    const { sink } = await filled(3);
    const first = sink.entriesUnsafe[0];
    assert.ok(first);
    first.reason = 'reescrito';
    first.hash = hashBody({ ...first, hash: undefined } as never);
    const check = verifyChain(sink.entriesUnsafe);
    assert.equal(check.ok, false);
  });
});

describe('AuditLog: reapertura y fallos', () => {
  it('reabrir sobre el mismo sink continúa la cadena', async () => {
    const { sink } = await filled(2);
    const reopened = await openWith(sink, 5000);
    const next = await reopened.record(draft);
    assert.equal(next.seq, 3);
    assert.equal(next.prevHash, sink.entriesUnsafe[1]?.hash);
    assert.deepEqual(await reopened.verify(), { ok: true, length: 3 });
  });

  it('abrir sobre una cadena rota falla en vez de seguir escribiendo', async () => {
    const { sink } = await filled(2);
    const first = sink.entriesUnsafe[0];
    assert.ok(first);
    first.reason = 'roto';
    await assert.rejects(openWith(sink), (e: unknown) => e instanceof AuditError && e.code === 'broken_chain');
  });

  it('si el sink falla, la escritura falla y no avanza la cadena', async () => {
    const memory = createMemoryAuditSink();
    let failNext = true;
    const flaky: AuditSink = {
      async append(entry) {
        if (failNext) {
          failNext = false;
          throw new Error('escritura fallida');
        }
        await memory.append(entry);
      },
      readAll: () => memory.readAll(),
    };
    const log = await openWith(flaky);
    await assert.rejects(log.record(draft), /escritura fallida/);
    const ok = await log.record(draft);
    assert.equal(ok.seq, 1);
    assert.equal(ok.prevHash, GENESIS_HASH);
    assert.deepEqual(await log.verify(), { ok: true, length: 1 });
  });

  it('usa el reloj inyectado para el instante', async () => {
    const clock = createManualClock(7);
    const sink = createMemoryAuditSink();
    const log = await AuditLog.open(sink, clock.now);
    clock.advance(93);
    const entry = await log.record(draft);
    assert.equal(entry.at, 100);
  });
});
