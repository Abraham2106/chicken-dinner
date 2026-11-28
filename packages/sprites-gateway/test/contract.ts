// Suite de contrato compartida por GatewayTransport y DirectTransport.
// Cualquier transporte que cumpla este contrato debe pasarla sin cambios.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import type { HttpTransport } from '../src/http.ts';
import { respond, scriptedTransport } from '../src/testing.ts';
import type { CallOptions, CallResult, ClientOptions, Endpoint } from '../src/transport.ts';
import { UsageLedger } from '../src/usage.ts';

function recordingSleep(delays: number[]): (ms: number) => Promise<void> {
  return async (ms: number): Promise<void> => {
    delays.push(ms);
  };
}

export interface ContractSubject {
  readonly endpoint: Endpoint;
  request(route: string, options?: CallOptions): Promise<CallResult>;
}

export type ContractFactory = (options: ClientOptions & { readonly transport: HttpTransport }) => ContractSubject;

export function runTransportContract(name: string, factory: ContractFactory): void {
  describe(`${name} (contrato)`, () => {
    it('envía la ruta y devuelve estado, cuerpo y request id', async () => {
      const script = scriptedTransport([
        respond(200, '{"ok":true}', { 'x-request-id': 'req-ok', 'content-type': 'application/json' }),
      ]);
      const subject = factory({ transport: script.transport });
      const result = await subject.request('/repos/acme/issues');
      assert.equal(result.status, 200);
      assert.equal(result.body, '{"ok":true}');
      assert.equal(result.requestId, 'req-ok');
      assert.equal(result.ok, true);
      assert.equal(script.calls[0]?.url.endsWith('/repos/acme/issues'), true);
      if (subject.endpoint.mode === 'gateway') {
        assert.equal(script.calls[0]?.headers['authorization'], undefined);
      } else {
        assert.equal(typeof script.calls[0]?.headers['authorization'], 'string');
      }
    });

    it('un 404 lanza GatewayError tipado con request id, nunca un valor vacío', async () => {
      const script = scriptedTransport([
        respond(404, '{"message":"no existe","request_id":"req-404"}'),
      ]);
      const subject = factory({ transport: script.transport, retry: { maxAttempts: 3 } });
      await assert.rejects(
        subject.request('/missing'),
        (error: unknown) => {
          assert.ok(error instanceof GatewayError);
          assert.equal(error.code, 'not_found');
          assert.equal(error.status, 404);
          assert.equal(error.requestId, 'req-404');
          assert.equal(error.retryable, false);
          return true;
        },
      );
      assert.equal(script.calls.length, 1);
    });

    it('reintenta 429 y 5xx y devuelve el resultado final', async () => {
      const script = scriptedTransport([
        respond(429, 'rate limited'),
        respond(503, 'down'),
        respond(200, 'ok'),
      ]);
      const delays: number[] = [];
      const subject = factory({
        transport: script.transport,
        retry: { maxAttempts: 3, baseDelayMs: 10, jitter: false, respectRetryAfter: false },
        sleep: recordingSleep(delays),
      });
      const result = await subject.request('/flaky');
      assert.equal(result.status, 200);
      assert.equal(result.attempts, 3);
      assert.deepEqual(delays, [10, 20]);
    });

    it('agota los intentos y conserva el último error', async () => {
      const script = scriptedTransport([
        respond(500, 'boom', { 'x-request-id': 'req-500' }),
        respond(500, 'boom', { 'x-request-id': 'req-500' }),
      ]);
      const subject = factory({
        transport: script.transport,
        retry: { maxAttempts: 2, baseDelayMs: 1 },
        sleep: recordingSleep([]),
      });
      await assert.rejects(
        subject.request('/always-down'),
        (error: unknown) => {
          assert.ok(error instanceof GatewayError);
          assert.equal(error.code, 'server');
          assert.equal(error.status, 500);
          assert.equal(error.requestId, 'req-500');
          assert.equal(error.attempts, 2);
          return true;
        },
      );
      assert.equal(script.calls.length, 2);
    });

    it('registra una entrada de uso por llamada', async () => {
      const ledger = new UsageLedger();
      const script = scriptedTransport([respond(200, '{"a":1}')]);
      const subject = factory({ transport: script.transport, ledger });
      await subject.request('/usage', { method: 'POST', body: '{"x":1}' });
      assert.equal(ledger.size, 1);
      const record = ledger.entries[0];
      assert.ok(record !== undefined);
      assert.equal(record.route, '/usage');
      assert.equal(record.mode, subject.endpoint.mode);
      assert.equal(record.provider, subject.endpoint.provider);
      assert.equal(record.status, 200);
      assert.equal(record.ok, true);
      assert.equal(record.attempts, 1);
      assert.ok(record.bytes > 0);
      assert.ok(record.ms >= 0);
    });
  });
}
