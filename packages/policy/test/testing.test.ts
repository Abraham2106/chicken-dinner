import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/index.ts';
import {
  createFakeGovernor,
  createManualClock,
  createMemoryAuditSink,
  createScriptedResolver,
} from '../src/testing.ts';

describe('fakes de testing', () => {
  it('el reloj manual avanza y se fija a voluntad', () => {
    const clock = createManualClock(100);
    assert.equal(clock.now(), 100);
    clock.advance(50);
    assert.equal(clock.now(), 150);
    clock.set(7);
    assert.equal(clock.now(), 7);
    assert.equal(createManualClock().now(), 1_700_000_000_000);
  });

  it('el resolver de mentira devuelve copias y falla con NXDOMAIN', async () => {
    const dns = createScriptedResolver({ 'a.test': ['1.2.3.4'] });
    const answers = await dns('a.test');
    answers.push('mutado');
    assert.deepEqual(await dns('a.test'), ['1.2.3.4']);
    await assert.rejects(dns('b.test'), /NXDOMAIN: b\.test/);
  });

  it('el sink en memoria devuelve copias y cuenta sus entradas', async () => {
    const sink = createMemoryAuditSink();
    assert.equal(sink.size, 0);
    await sink.append({
      seq: 1, at: 1, kind: 'llm.call', name: 'm', subject: { user: 'a' }, outcome: 'allow',
      stage: 'allowed', ruleId: null, reason: 'x', prevHash: '0'.repeat(64), hash: 'h',
    });
    assert.equal(sink.size, 1);
    const [copy] = await sink.readAll();
    assert.ok(copy);
    assert.equal(copy.hash, 'h');
  });

  it('createFakeGovernor en modo approve aprueba solicitudes al instante', async () => {
    const { governor, sink, queue } = await createFakeGovernor({
      policy: { id: 'p', version: 1, rules: [{ id: 'h', effect: 'require-approval' }] },
      approvals: 'approve',
    });
    const v = await governor.govern({ kind: 'machine.create', name: 'vm', subject: {}, attributes: {} });
    assert.equal(v.allowed, true);
    assert.equal(queue.list('approved').length, 1);
    assert.equal(sink.size, 1);
  });

  it('createFakeGovernor en modo reject rechaza solicitudes al instante', async () => {
    const { governor } = await createFakeGovernor({
      policy: { id: 'p', version: 1, rules: [{ id: 'h', effect: 'require-approval' }] },
      approvals: 'reject',
    });
    const v = await governor.govern({ kind: 'machine.create', name: 'vm', subject: {}, attributes: {} });
    assert.equal(v.allowed, false);
  });
});

describe('API pública', () => {
  it('exporta los componentes de cada pieza del paquete', () => {
    const names = [
      'parsePolicy', 'evaluate', 'parseAction', 'BudgetManager', 'createMemoryCounterStore',
      'createNetworkGuard', 'classifyIp', 'parseCidr', 'ApprovalQueue', 'awaitApproval',
      'redactText', 'redactValue', 'AuditLog', 'verifyChain', 'createGovernor', 'compileGlob',
    ] as const;
    for (const name of names) assert.notEqual(api[name], undefined, name);
    assert.deepEqual([...api.ACTION_KINDS], [
      'llm.call', 'tool.invoke', 'net.fetch', 'machine.exec', 'machine.create', 'file.write', 'payment.spend',
    ]);
  });
});
