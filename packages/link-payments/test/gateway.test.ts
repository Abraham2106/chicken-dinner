// El adapter del gateway pasa la MISMA suite de contrato que el fake, contra un
// servidor node:http que habla la ruta documentada del connector de Sprites.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments
// https://docs.fly.io/sprites/concepts/connectors.md

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isLinkPaymentsError, type LinkErrorCode } from '../src/errors.ts';
import { createGatewayExecutor } from '../src/gateway-executor.ts';
import { createManualClock, sampleInput } from '../src/testing.ts';
import { fetchTransport, type HttpTransport } from '../src/transport.ts';
import { startFakeLinkServer } from './fakes/link-server.ts';
import { runLinkContract } from './contract.ts';

runLinkContract('gateway + servidor HTTP falso', async () => {
  const clock = createManualClock();
  const server = await startFakeLinkServer({ clock: clock.now });
  const executor = createGatewayExecutor({ baseUrl: server.base, mode: 'gateway', transport: fetchTransport });
  return {
    executor,
    approve: (id: string): void => {
      server.approve(id);
    },
    decline: (id: string): void => {
      server.decline(id);
    },
    clock,
    teardown: () => server.close(),
  };
});

describe('adapter del gateway (específico)', () => {
  it('usa la ruta del gateway, sin Authorization y con request_approval=true', async () => {
    const server = await startFakeLinkServer();
    try {
      const local = new URL(server.base);
      const transport: HttpTransport = async (request) => {
        const url = new URL(request.url);
        url.protocol = local.protocol;
        url.host = local.host;
        return fetchTransport({ ...request, url: url.toString() });
      };
      // Sin baseUrl: la URL se construye con connectionId y el transporte la
      // reescribe al servidor local, conservando el path del gateway.
      const executor = createGatewayExecutor({ connectionId: 'conn_lab', transport });
      const request = await executor.create(sampleInput());
      assert.match(request.id, /^lsrq_/);

      const createCall = server.recorded.find(
        (call) => call.method === 'POST' && call.path === '/v1/gateway/link/conn_lab/spend_requests',
      );
      if (createCall === undefined) throw new Error('no se registró la llamada de creación');
      assert.equal(createCall.authorization, undefined);
      const body = JSON.parse(createCall.body) as Record<string, unknown>;
      assert.equal(body['request_approval'], true);
      assert.equal(body['merchant_name'], 'Stripe Press');
      assert.equal(body['amount'], 3500);
      assert.ok(String(body['context']).length >= 100);
    } finally {
      await server.close();
    }
  });

  it('la tarjeta solo aparece con include=card después de la aprobación humana', async () => {
    const server = await startFakeLinkServer();
    try {
      const executor = createGatewayExecutor({ baseUrl: server.base });
      const request = await executor.create(sampleInput());
      assert.equal((await executor.retrieve(request.id, { includeCard: true })).card, undefined);
      server.approve(request.id);
      const approved = await executor.retrieve(request.id, { includeCard: true });
      assert.equal(approved.status, 'approved');
      assert.notEqual(approved.card, undefined);
      assert.equal(
        Date.parse(approved.card!.expiresAt) - Date.parse(approved.approvedAt!),
        12 * 60 * 60 * 1_000,
      );
      const retrieveCall = server.recorded.filter(
        (call) => call.method === 'GET' && call.path.includes(`/${request.id}`),
      );
      assert.ok(retrieveCall.length >= 2);
      assert.ok(retrieveCall.some((call) => call.path.includes('include=card')));
    } finally {
      await server.close();
    }
  });

  it('traduce códigos HTTP a errores tipados, nunca a lista vacía ni a "no"', async () => {
    const cases: ReadonlyArray<readonly [number, LinkErrorCode]> = [
      [401, 'auth'],
      [403, 'auth'],
      [404, 'not_found'],
      [409, 'conflict'],
      [429, 'rate_limited'],
      [400, 'invalid_request'],
      [500, 'api'],
    ];
    for (const [status, code] of cases) {
      const server = await startFakeLinkServer({ forceStatus: status });
      try {
        const executor = createGatewayExecutor({ baseUrl: server.base });
        await assert.rejects(executor.create(sampleInput()), (error: unknown) => isLinkPaymentsError(error, code));
        server.setForceStatus(status);
        await assert.rejects(executor.list(), (error: unknown) => isLinkPaymentsError(error, code));
      } finally {
        await server.close();
      }
    }
  });

  it('un fallo de transporte se reporta como error, no como aprobación denegada', async () => {
    const executor = createGatewayExecutor({
      connectionId: 'conn_lab',
      transport: async () => {
        throw new Error('red caída');
      },
    });
    await assert.rejects(executor.create(sampleInput()), (error: unknown) => isLinkPaymentsError(error, 'transport'));
    await assert.rejects(executor.list(), (error: unknown) => isLinkPaymentsError(error, 'transport'));
  });

  it('en modo directo inyecta el header del llamador sin guardarlo', async () => {
    let seen: Record<string, string> | undefined;
    const transport: HttpTransport = async (request) => {
      seen = request.headers;
      return {
        status: 200,
        headers: {},
        body: new TextEncoder().encode(JSON.stringify({ data: [] })),
      };
    };
    const executor = createGatewayExecutor({
      mode: 'direct',
      baseUrl: 'https://link.example.test',
      transport,
      authorization: () => 'Bearer valor-inyectado-por-el-llamador',
    });
    assert.deepEqual(await executor.list(), []);
    assert.equal(seen?.['authorization'], 'Bearer valor-inyectado-por-el-llamador');
    assert.equal(executor.name, 'link-direct');
  });

  it('un connectionId inválido se rechaza antes de hacer ninguna petición', () => {
    assert.throws(
      () => createGatewayExecutor({ connectionId: '../fuga' }),
      (error: unknown) => isLinkPaymentsError(error, 'invalid_request'),
    );
    assert.throws(
      () => createGatewayExecutor({}),
      (error: unknown) => isLinkPaymentsError(error, 'invalid_request'),
    );
  });
});
