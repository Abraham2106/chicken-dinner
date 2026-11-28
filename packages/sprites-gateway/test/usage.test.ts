import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import { UsageLedger, summarizeUsage } from '../src/usage.ts';

function input(overrides: Partial<Parameters<UsageLedger['record']>[0]> = {}) {
  return {
    provider: 'github',
    route: '/repos/acme/issues',
    mode: 'gateway' as const,
    bytes: 120,
    ms: 42,
    status: 200,
    ok: true,
    attempts: 1,
    requestId: 'req-1',
    ...overrides,
  };
}

describe('registro de uso', () => {
  it('guarda una entrada con proveedor, ruta, bytes, ms y estado', () => {
    const ledger = new UsageLedger();
    const record = ledger.record(input({ at: '2026-11-27T00:00:00.000Z' }));
    assert.equal(record.provider, 'github');
    assert.equal(record.route, '/repos/acme/issues');
    assert.equal(record.bytes, 120);
    assert.equal(record.ms, 42);
    assert.equal(record.status, 200);
    assert.equal(record.at, '2026-11-27T00:00:00.000Z');
  });

  it('exporta a JSON copias desacopladas y permite reset', () => {
    const ledger = new UsageLedger();
    ledger.record(input());
    const json = ledger.toJSON();
    assert.equal(json.length, 1);
    json.pop();
    assert.equal(ledger.size, 1);
    assert.equal(ledger.entries[0]?.bytes, 120);
    ledger.reset();
    assert.equal(ledger.size, 0);
  });

  it('limita el número de entradas conservando las más recientes', () => {
    const ledger = new UsageLedger(2);
    ledger.record(input({ route: '/a' }));
    ledger.record(input({ route: '/b' }));
    ledger.record(input({ route: '/c' }));
    assert.deepEqual(
      ledger.toJSON().map((record) => record.route),
      ['/b', '/c'],
    );
  });

  it('rechaza entradas inválidas', () => {
    const ledger = new UsageLedger();
    assert.throws(() => ledger.record(input({ provider: '' })), GatewayError);
    assert.throws(() => ledger.record(input({ bytes: -1 })), GatewayError);
    assert.throws(() => ledger.record(input({ attempts: 0 })), GatewayError);
    assert.throws(() => new UsageLedger(0), GatewayError);
  });

  it('resume por proveedor, estado y reintentos', () => {
    const ledger = new UsageLedger();
    ledger.record(input());
    ledger.record(input({ status: 500, ok: false, attempts: 3, bytes: 10, ms: 8 }));
    const summary = summarizeUsage(ledger.toJSON());
    assert.equal(summary.calls, 2);
    assert.equal(summary.ok, 1);
    assert.equal(summary.bytes, 130);
    assert.equal(summary.ms, 50);
    assert.equal(summary.retries, 2);
    assert.equal(summary.byProvider['github']?.calls, 2);
    assert.equal(summary.byStatus['500'], 1);
  });
});
