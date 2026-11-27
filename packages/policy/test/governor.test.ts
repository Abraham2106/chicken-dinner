import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLog, type AuditEntry, type AuditSink } from '../src/audit.ts';
import { ApprovalQueue } from '../src/approval.ts';
import { createGovernor, type Verdict } from '../src/governor.ts';
import { parsePolicy } from '../src/policy.ts';
import { PolicyError, type Action } from '../src/types.ts';
import { createFakeGovernor, createManualClock, createMemoryAuditSink, createScriptedResolver } from '../src/testing.ts';

const base = (rules: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'gobierno',
  version: 1,
  rules,
  ...extra,
});

function llm(overrides: Partial<Action> = {}): Action {
  return {
    kind: 'llm.call',
    name: 'gpt-4o',
    subject: { user: 'ana', agent: 'planner' },
    attributes: {},
    ...overrides,
  };
}

function assertAllowed(v: Verdict): asserts v is Extract<Verdict, { allowed: true }> {
  assert.equal(v.allowed, true, v.allowed ? '' : `denegado en ${v.stage}: ${v.reason}`);
}

function assertDenied(v: Verdict, stage: string): Extract<Verdict, { allowed: false }> {
  if (v.allowed) assert.fail(`se esperaba denegación en ${stage}`);
  assert.equal(v.stage, stage, v.reason);
  return v;
}

const allowLlm = { id: 'allow-llm', effect: 'allow', when: { kind: 'llm.call' } };

describe('govern: decisión del motor de reglas', () => {
  it('permite y entrega una reserva que luego se liquida', async () => {
    const { governor, sink } = await createFakeGovernor({ policy: base([allowLlm]) });
    const v = await governor.govern(llm());
    assertAllowed(v);
    assert.equal(v.decision.rule?.id, 'allow-llm');
    assert.equal(v.approval, undefined);
    const paid = await governor.settle(v.reservation.id, { tokens: 120 });
    assert.equal(paid.tokens, 120);
    assert.equal(sink.size, 1);
    assert.equal(sink.entriesUnsafe[0]?.outcome, 'allow');
    assert.equal(sink.entriesUnsafe[0]?.stage, 'allowed');
  });

  it('deny explícito corta en la etapa policy y se audita con la explicación', async () => {
    const { governor, sink } = await createFakeGovernor({
      policy: base([{ id: 'no-gpt', effect: 'deny', priority: 5, when: { name: 'gpt-*' }, description: 'sin GPT' }]),
    });
    const v = assertDenied(await governor.govern(llm()), 'policy');
    assert.match(v.reason, /no-gpt/);
    assert.match(v.reason, /Motivo: sin GPT/);
    assert.equal(sink.entriesUnsafe[0]?.ruleId, 'no-gpt');
    assert.equal(sink.entriesUnsafe[0]?.outcome, 'deny');
  });

  it('sin reglas, el default deny bloquea', async () => {
    const { governor } = await createFakeGovernor({ policy: base([]) });
    const v = assertDenied(await governor.govern(llm()), 'policy');
    assert.match(v.reason, /default "deny"/);
  });

  it('la condición numérica decide según el estimado', async () => {
    const { governor } = await createFakeGovernor({
      policy: base([{
        id: 'tope',
        effect: 'deny',
        when: { kind: 'payment.spend', conditions: [{ path: 'estimate.usd', op: 'gt', value: 50 }] },
      }, { id: 'pagos', effect: 'allow', when: { kind: 'payment.spend' } }]),
    });
    assertAllowed(await governor.govern({ kind: 'payment.spend', name: 'proveedor', subject: {}, attributes: {}, estimate: { usd: 10 } }));
    assertDenied(await governor.govern({ kind: 'payment.spend', name: 'proveedor', subject: {}, attributes: {}, estimate: { usd: 75 } }), 'policy');
  });

  it('una entrada inválida lanza PolicyError y no llega a auditarse', async () => {
    const { governor, sink } = await createFakeGovernor({ policy: base([allowLlm]) });
    await assert.rejects(governor.govern({ kind: 'shell.run', name: 'x' } as unknown as Action), PolicyError);
    assert.equal(sink.size, 0);
  });
});

describe('govern: guardia de red para net.fetch', () => {
  const netRule = { id: 'web', effect: 'allow', when: { kind: 'net.fetch' } };

  it('una URL pública permitida por la regla pasa la guardia', async () => {
    const { governor } = await createFakeGovernor({
      policy: base([netRule]),
      network: { allowHosts: ['*.example.com'] },
    });
    assertAllowed(await governor.govern({ kind: 'net.fetch', name: 'https://api.example.com/v1', subject: {}, attributes: {} }));
  });

  it('una URL de metadata se bloquea en la etapa network aunque la regla diga allow', async () => {
    const { governor, sink } = await createFakeGovernor({ policy: base([netRule]) });
    const v = assertDenied(
      await governor.govern({ kind: 'net.fetch', name: 'https://169.254.169.254/latest/', subject: {}, attributes: {} }),
      'network',
    );
    assert.match(v.reason, /^metadata_address/);
    assert.equal(sink.entriesUnsafe[0]?.stage, 'network');
  });

  it('DNS rebinding: un dominio que resuelve a privada se bloquea', async () => {
    const { governor } = await createFakeGovernor({
      policy: base([netRule]),
      dns: { 'trampa.example.com': ['10.1.2.3'] },
    });
    const v = assertDenied(
      await governor.govern({ kind: 'net.fetch', name: 'https://trampa.example.com/', subject: {}, attributes: {} }),
      'network',
    );
    assert.match(v.reason, /private_address/);
  });

  it('la guardia de red no se aplica a otros kinds', async () => {
    const { governor } = await createFakeGovernor({
      policy: base([{ id: 'exec', effect: 'allow', when: { kind: 'machine.exec' } }]),
      network: {},
    });
    assertAllowed(await governor.govern({ kind: 'machine.exec', name: 'curl http://169.254.169.254', subject: {}, attributes: {} }));
  });
});

describe('govern: aprobaciones humanas', () => {
  const approveRule = base([{ id: 'humano', effect: 'require-approval', when: { kind: 'file.write' } }]);
  const write: Action = { kind: 'file.write', name: '/datos/contrato.docx', subject: { user: 'ana' }, attributes: {} };

  it('pausa hasta que un operador aprueba desde fuera', async () => {
    const { governor, queue } = await createFakeGovernor({ policy: approveRule, approvals: 'manual', approvalTimeoutMs: 60_000 });
    const pending = governor.govern(write);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const [request] = queue.list('pending');
    assert.ok(request);
    assert.equal(request.kind, 'file.write');
    queue.approve(request.id, 'operador', 'revisado');
    const v = await pending;
    assertAllowed(v);
    assert.equal(v.approval?.status, 'approved');
    assert.equal(v.approval?.decidedBy, 'operador');
  });

  it('un rechazo humano deniega en la etapa approval', async () => {
    const { governor, queue } = await createFakeGovernor({ policy: approveRule, approvals: 'manual', approvalTimeoutMs: 60_000 });
    const pending = governor.govern(write);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const [request] = queue.list('pending');
    assert.ok(request);
    queue.reject(request.id, 'operador', 'fuera de horario');
    const v = assertDenied(await pending, 'approval');
    assert.match(v.reason, /rejected: fuera de horario/);
    assert.equal(v.approval?.status, 'rejected');
  });

  it('sin respuesta, el timeout expira la solicitud y deniega', async () => {
    const { governor, queue } = await createFakeGovernor({ policy: approveRule, approvals: 'manual', approvalTimeoutMs: 20 });
    const v = assertDenied(await governor.govern(write), 'approval');
    assert.equal(v.approval?.status, 'expired');
    assert.equal(queue.get(v.approval?.id ?? '')?.status, 'expired');
  });

  it('el modo approve responde al instante', async () => {
    const { governor } = await createFakeGovernor({ policy: approveRule, approvals: 'approve' });
    assertAllowed(await governor.govern(write));
  });

  it('el modo reject deniega al instante', async () => {
    const { governor } = await createFakeGovernor({ policy: approveRule, approvals: 'reject' });
    assertDenied(await governor.govern(write), 'approval');
  });

  it('la solicitud de aprobación lleva el resumen con secretos ya redactados', async () => {
    const { governor, queue } = await createFakeGovernor({ policy: approveRule, approvals: 'manual', approvalTimeoutMs: 20 });
    await governor.govern({
      kind: 'file.write',
      name: '/tmp/sk-abcdefghijklmnopqrstuv.txt',
      subject: {},
      attributes: { header: 'Bearer abcdef123456', note: 'ok' },
    });
    const [request] = queue.list();
    assert.ok(request);
    assert.doesNotMatch(request.summary, /abcdefghijklmnop/);
    assert.doesNotMatch(request.summary, /abcdef123456/);
    assert.match(request.summary, /\[REDACTED:openai-key\]/);
    assert.match(request.summary, /\[REDACTED:bearer-token\]/);
  });

  it('si la regla exige aprobación y no hay cola configurada, deniega', () => {
    const governor = createGovernor({ policy: parsePolicy(approveRule) });
    return governor.govern(write).then((v) => {
      assertDenied(v, 'approval');
    });
  });

  it('la aprobación no salta el presupuesto', async () => {
    const policy = base([{ id: 'humano', effect: 'require-approval', when: { kind: 'file.write' } }], {
      budgets: [{ id: 'escrituras', scope: 'global', window: 'day', limit: { calls: 1 } }],
    });
    const { governor, queue } = await createFakeGovernor({ policy, approvals: 'approve' });
    assertAllowed(await governor.govern(write));
    const second = assertDenied(await governor.govern(write), 'budget');
    assert.match(second.reason, /escrituras/);
    assert.equal(queue.list('approved').length, 2);
  });
});

describe('govern: presupuestos', () => {
  const budgeted = base([allowLlm], {
    budgets: [
      { id: 'llamadas-dia', scope: 'user', window: 'day', limit: { calls: 2 } },
      { id: 'usd-run', scope: 'global', window: 'run', limit: { usd: 1 } },
    ],
  });

  it('corta en la etapa budget cuando se agota el cupo del usuario', async () => {
    const { governor } = await createFakeGovernor({ policy: budgeted });
    assertAllowed(await governor.govern(llm()));
    assertAllowed(await governor.govern(llm()));
    const v = assertDenied(await governor.govern(llm()), 'budget');
    assert.match(v.reason, /llamadas-dia.*calls/);
    assertAllowed(await governor.govern(llm({ subject: { user: 'luis' } })));
  });

  it('settle con el costo real libera presupuesto; cancel libera sin cobrar', async () => {
    const { governor } = await createFakeGovernor({ policy: budgeted });
    const first = await governor.govern(llm());
    assertAllowed(first);
    await governor.settle(first.reservation.id, { usd: 0.4 });
    const usage = await governor.budgets.inspect({ user: 'ana', run: 'r1' });
    assert.equal(usage.find((u) => u.ruleId === 'llamadas-dia')?.committed.calls, 1);
    assert.equal(usage.find((u) => u.ruleId === 'llamadas-dia')?.held.calls, 0);

    const second = await governor.govern(llm());
    assertAllowed(second);
    await governor.cancel(second.reservation.id);
    assert.equal((await governor.budgets.inspect({ user: 'ana' })).find((u) => u.ruleId === 'llamadas-dia')?.held.calls, 0);
  });

  it('el estimado de USD también se reserva y limita', async () => {
    const { governor } = await createFakeGovernor({ policy: budgeted });
    assertAllowed(await governor.govern(llm({ estimate: { usd: 0.9 } })));
    const v = assertDenied(await governor.govern(llm({ estimate: { usd: 0.2 } })), 'budget');
    assert.match(v.reason, /usd-run/);
  });

  it('un denegado por presupuesto no deja retención', async () => {
    const { governor } = await createFakeGovernor({ policy: budgeted });
    assertAllowed(await governor.govern(llm({ subject: { user: 'z' } })));
    assertAllowed(await governor.govern(llm({ subject: { user: 'z' } })));
    assertDenied(await governor.govern(llm({ subject: { user: 'z' } })), 'budget');
    const usage = await governor.budgets.inspect({ user: 'z' });
    assert.equal(usage.find((u) => u.ruleId === 'llamadas-dia')?.held.calls, 2);
  });

  it('si la auditoría falla, se deniega con error y la reserva se libera', async () => {
    const memory = createMemoryAuditSink();
    const broken: AuditSink = {
      append: async () => {
        throw new Error('disco de auditoría caído');
      },
      readAll: () => memory.readAll(),
    };
    const audit = await AuditLog.open(broken);
    const governor = createGovernor({
      policy: parsePolicy(budgeted),
      audit,
      now: createManualClock(0).now,
    });
    await assert.rejects(governor.govern(llm()), /disco de auditoría caído/);
    assert.equal(governor.budgets.openReservations, 0);
  });

  it('la misma acción sin auditoría configurada igual se gobierna', async () => {
    const governor = createGovernor({ policy: parsePolicy(base([allowLlm])) });
    assertAllowed(await governor.govern(llm()));
  });

  it('un gobernador sin cola de aprobaciones ni red sigue funcionando para allow', async () => {
    const queue = new ApprovalQueue();
    const governor = createGovernor({
      policy: parsePolicy(base([allowLlm])),
      approvals: { queue, timeoutMs: 1000 },
      network: { resolver: createScriptedResolver({}) },
    });
    assertAllowed(await governor.govern(llm()));
    assert.equal(queue.list().length, 0);
  });
});

describe('auditoría de cada decisión', () => {
  it('registra una entrada por cada veredicto, con la cadena íntegra al final', async () => {
    const { governor, audit, sink } = await createFakeGovernor({
      policy: base([allowLlm, { id: 'no-tools', effect: 'deny', when: { kind: 'tool.invoke' } }]),
    });
    await governor.govern(llm());
    await governor.govern({ kind: 'tool.invoke', name: 'search', subject: {}, attributes: {} });
    await governor.govern({ kind: 'net.fetch', name: 'https://x', subject: {}, attributes: {} });
    const entries: AuditEntry[] = await audit.entries();
    assert.deepEqual(entries.map((e) => `${e.kind}:${e.outcome}:${e.stage}`), [
      'llm.call:allow:allowed',
      'tool.invoke:deny:policy',
      'net.fetch:deny:policy',
    ]);
    assert.equal(sink.size, 3);
    assert.deepEqual(await audit.verify(), { ok: true, length: 3 });
  });

  it('redacta el nombre y la razón antes de auditar', async () => {
    const { governor, audit } = await createFakeGovernor({ policy: base([]) });
    await governor.govern({
      kind: 'llm.call',
      name: 'gpt-4o ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      subject: { user: 'ana' },
      attributes: {},
    });
    const [entry] = await audit.entries();
    assert.ok(entry);
    assert.doesNotMatch(entry.name, /ghp_/);
    assert.match(entry.name, /\[REDACTED:github-token\]/);
  });

  it('el reloj del gobernador marca el instante de cada registro', async () => {
    const { governor, audit, clock } = await createFakeGovernor({ policy: base([allowLlm]), start: 500 });
    clock.advance(1000);
    await governor.govern(llm());
    const [entry] = await audit.entries();
    assert.equal(entry?.at, 1500);
  });
});
