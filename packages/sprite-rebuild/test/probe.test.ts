// Prueba de vida de conectores: descubrimiento por /v1/gateway/list y sondeo
// de dos rutas por conector (una inocua 2xx, una prohibida 403 esperada).
// Todo pasa por fetchTransport y un servidor node:http local; el gateway nunca
// recibe Authorization y el reporte no contiene credenciales.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isSpriteRebuildError } from '../src/errors.ts';
import { discoverConnectors, probeConnectors } from '../src/probe.ts';
import { createFakeTransport, createMemoryReportSink } from '../src/testing.ts';
import { fetchTransport, GATEWAY_LIST_URL, gatewayUrl, resolveRemoteEndpoint } from '../src/transport.ts';
import type { ProbeTarget, ReportSink } from '../src/types.ts';
import { jsonReply, redirectFetch, startFakeHttp, type FakeHttpServer } from './fakes.ts';

const GATEWAY_LIST = {
  connections: [
    {
      provider: 'box', id: 'conn_box',
      gateway_base_url: 'https://api.sprites.dev/v1/gateway/box/conn_box',
    },
    {
      provider: 'pinecone', connection_id: 'conn_pc',
      gateway_base_url: 'https://api.sprites.dev/v1/gateway/pinecone/conn_pc',
    },
  ],
  providers: [{ provider: 'ollama', setup_url: 'https://dashboard.example/connect/ollama' }],
  available: [{ provider: 'apify', setup_url: 'https://dashboard.example/connect/apify' }],
};

const TARGETS: readonly ProbeTarget[] = [
  { provider: 'box', connectionId: 'conn_box', innocuousPath: '/files', forbiddenPath: '/admin' },
  { provider: 'pinecone', connectionId: 'conn_pc', innocuousPath: '/indexes', forbiddenPath: '/admin' },
  { provider: 'apify', connectionId: 'conn_ap', innocuousPath: '/runs', forbiddenPath: '/admin' },
  { provider: 'slack', connectionId: 'conn_slack', innocuousPath: '/auth.test', forbiddenPath: '/admin' },
];

function probeHandler(request: {
  method: string;
  path: string;
  body: string;
}): ReturnType<typeof jsonReply> {
  if (request.path === '/v1/gateway/box/conn_box/files') return jsonReply({ ok: true });
  if (request.path === '/v1/gateway/box/conn_box/admin') return jsonReply({ error: 'forbidden' }, 403);
  if (request.path === '/v1/gateway/pinecone/conn_pc/indexes') return jsonReply({ ok: true });
  if (request.path === '/v1/gateway/pinecone/conn_pc/admin') return jsonReply({ ok: true });
  if (request.path === '/v1/gateway/apify/conn_ap/runs') return jsonReply({ error: 'server' }, 500);
  if (request.path === '/v1/gateway/apify/conn_ap/admin') return jsonReply({ error: 'forbidden' }, 403);
  if (request.path === '/v1/gateway/slack/conn_slack/auth.test') return jsonReply({ ok: true });
  if (request.path === '/v1/gateway/slack/conn_slack/admin') return jsonReply({ error: 'not found' }, 404);
  return jsonReply({ error: 'ruta no prevista' }, 404);
}

async function withProbeServer<T>(run: (server: FakeHttpServer) => Promise<T>): Promise<T> {
  const server = await startFakeHttp(probeHandler);
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

describe('descubrimiento de conectores', () => {
  it('lee connections/providers del gateway sin enviar Authorization', async () => {
    const server = await startFakeHttp(() => jsonReply(GATEWAY_LIST));
    try {
      const transport = fetchTransport(redirectFetch(server.baseUrl));
      assert.deepEqual(await discoverConnectors(transport), [
        { provider: 'box', connectionId: 'conn_box' },
        { provider: 'pinecone', connectionId: 'conn_pc' },
      ]);
      assert.equal(server.requests.length, 1);
      assert.equal(server.requests[0]?.path, '/v1/gateway/list');
      assert.equal(server.requests[0]?.method, 'GET');
      assert.equal(server.requests[0]?.headers['authorization'], undefined);
      assert.equal(GATEWAY_LIST_URL, 'https://api.sprites.dev/v1/gateway/list');
    } finally {
      await server.close();
    }
  });

  it('acepta la variante connectors y deduplica conexiones', async () => {
    const transport = createFakeTransport(() => jsonReply({
      connectors: [
        { provider: 'box', connection_id: 'conn_box' },
        { provider: 'box', id: 'conn_box' },
        { provider: 'notion', id: 'conn_notion' },
      ],
    }));
    assert.deepEqual(await discoverConnectors(transport), [
      { provider: 'box', connectionId: 'conn_box' },
      { provider: 'notion', connectionId: 'conn_notion' },
    ]);
  });

  it('trata una respuesta sin listas conocidas como error, no como lista vacía', async () => {
    const transport = createFakeTransport(() => jsonReply({ connected: [] }));
    await assert.rejects(discoverConnectors(transport), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      return true;
    });
  });

  it('rechaza listas mal formadas', async () => {
    const bodies: readonly unknown[] = [
      { connections: {} },
      { connections: [42] },
      { connections: [{ connection_id: 'conn_x' }] },
    ];
    for (const body of bodies) {
      const transport = createFakeTransport(() => jsonReply(body));
      await assert.rejects(discoverConnectors(transport), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'api_error'));
        return true;
      });
    }
  });
});

describe('prueba de vida de conectores', () => {
  it('informa de innocuas 2xx y prohibidas 403, y marca las desviaciones', async () => {
    await withProbeServer(async (server) => {
      const sink = createMemoryReportSink();
      const report = await probeConnectors(
        { targets: TARGETS, reportName: 'connector-probe.json' },
        { transport: fetchTransport(redirectFetch(server.baseUrl)), sink, now: () => new Date('2026-11-27T12:00:00.000Z') },
      );

      assert.equal(report.version, 1);
      assert.equal(report.generatedAt, '2026-11-27T12:00:00.000Z');
      assert.deepEqual(report.summary, { total: 4, passed: 1, failed: 3 });
      const [box, pinecone, apify, slack] = report.connectors;
      assert.ok(box && pinecone && apify && slack);
      assert.deepEqual(box.innocuous, { kind: 'innocuous', status: 200, ok: true, expected: '2xx' });
      assert.deepEqual(box.forbidden, { kind: 'forbidden', status: 403, ok: true, expected: '403' });
      assert.equal(box.ok, true);
      assert.equal(pinecone.ok, false);
      assert.deepEqual(pinecone.forbidden, { kind: 'forbidden', status: 200, ok: false, expected: '403' });
      assert.equal(apify.ok, false);
      assert.deepEqual(apify.innocuous, { kind: 'innocuous', status: 500, ok: false, expected: '2xx' });
      assert.equal(slack.ok, false);
      assert.deepEqual(slack.forbidden, { kind: 'forbidden', status: 404, ok: false, expected: '403' });

      const written = sink.reports.get('connector-probe.json');
      assert.ok(written);
      assert.deepEqual(JSON.parse(written), report);
      assert.equal(written.includes('authorization'), false);
      assert.equal(written.includes('Bearer'), false);
      assert.equal(server.requests.length, 8);
      for (const request of server.requests) {
        assert.equal(request.headers['authorization'], undefined);
      }
    });
  });

  it('el descubrimiento alimenta el sondeo sin credenciales', async () => {
    const server = await startFakeHttp((request) => {
      if (request.path === '/v1/gateway/list') return jsonReply({
        connections: [{
          provider: 'box', id: 'conn_box',
          gateway_base_url: 'https://api.sprites.dev/v1/gateway/box/conn_box',
        }],
        providers: [{ provider: 'pinecone', setup_url: 'https://dashboard.example/connect/pinecone' }],
      });
      return probeHandler(request);
    });
    try {
      const transport = fetchTransport(redirectFetch(server.baseUrl));
      const refs = await discoverConnectors(transport);
      assert.deepEqual(refs, [{ provider: 'box', connectionId: 'conn_box' }]);
      const report = await probeConnectors({
        targets: refs.map((ref) => ({ ...ref, innocuousPath: '/files', forbiddenPath: '/admin' })),
      }, { transport, sink: createMemoryReportSink() });
      assert.deepEqual(report.summary, { total: 1, passed: 1, failed: 0 });
      assert.equal(server.requests.filter((request) => request.path.startsWith('/v1/gateway/box/')).length, 2);
      assert.equal(server.requests.some((request) => request.path.includes('/pinecone/')), false);
    } finally {
      await server.close();
    }
  });

  it('repetir el sondeo produce el mismo reporte: los pasos son idempotentes', async () => {
    await withProbeServer(async (server) => {
      const target = TARGETS[0]!;
      const sink = createMemoryReportSink();
      const deps = {
        transport: fetchTransport(redirectFetch(server.baseUrl)),
        sink,
        now: () => new Date('2026-11-27T12:00:00.000Z'),
      };
      const first = await probeConnectors({ targets: [target] }, deps);
      const firstReport = sink.reports.get('connector-probe.json');
      const second = await probeConnectors({ targets: [target] }, deps);
      assert.deepEqual(second, first);
      assert.equal(sink.reports.get('connector-probe.json'), firstReport);
      assert.equal(server.requests.length, 4);
    });
  });

  it('propaga método y cuerpo de la prueba inocua al gateway', async () => {
    const server = await startFakeHttp(probeHandler);
    try {
      const sink = createMemoryReportSink();
      await probeConnectors({
        targets: [{
          provider: 'box', connectionId: 'conn_box', innocuousPath: '/files',
          forbiddenPath: '/admin', method: 'POST', body: '{"probe":true}',
        }],
      }, { transport: fetchTransport(redirectFetch(server.baseUrl)), sink });
      const innocuous = server.requests.find((request) => request.path.endsWith('/files'));
      assert.ok(innocuous);
      assert.equal(innocuous.method, 'POST');
      assert.equal(innocuous.body, '{"probe":true}');
    } finally {
      await server.close();
    }
  });

  it('un conector que no responde agota su timeout y se registra como error', async () => {
    const server = await startFakeHttp(async (request) => {
      if (request.path === '/v1/gateway/box/conn_box/files') {
        await new Promise<void>((resolve) => setTimeout(resolve, 150));
      }
      return probeHandler(request);
    });
    try {
      const sink = createMemoryReportSink();
      const report = await probeConnectors({
        targets: [{
          provider: 'box', connectionId: 'conn_box',
          innocuousPath: '/files', forbiddenPath: '/admin', timeoutMs: 20,
        }],
      }, { transport: fetchTransport(redirectFetch(server.baseUrl)), sink });
      const connector = report.connectors[0];
      assert.ok(connector);
      assert.equal(connector.innocuous.ok, false);
      assert.equal(connector.innocuous.status, null);
      assert.deepEqual(connector.error, { code: 'transport_failed', message: 'fallo de red con api.sprites.dev' });
      assert.deepEqual(connector.forbidden, { kind: 'forbidden', status: 403, ok: true, expected: '403' });
      assert.equal(report.summary.failed, 1);
    } finally {
      await server.close();
    }
  });

  it('un parámetro inválido se registra como error sin detener el resto', async () => {
    const sink = createMemoryReportSink();
    const transport = createFakeTransport(() => ({ status: 200, body: '{}' }));
    const report = await probeConnectors({
      targets: [
        {
          provider: 'mala/proveedor', connectionId: 'conn_x',
          innocuousPath: '/files', forbiddenPath: '/admin',
        },
        TARGETS[0]!,
      ],
    }, { transport, sink });

    assert.deepEqual(report.summary, { total: 2, passed: 0, failed: 2 });
    const connector = report.connectors[0];
    assert.ok(connector);
    assert.equal(connector.ok, false);
    assert.deepEqual(connector.error, { code: 'invalid_input', message: 'provider inválido' });
    assert.equal(connector.innocuous.status, null);
    assert.equal(report.connectors[1]?.ok, false);
    // El conector inválido no consume transporte; el siguiente se sondea igual.
    assert.equal(transport.calls.length, 2);
  });

  it('un fallo al escribir el reporte se tipa como report_failed', async () => {
    const brokenSink: ReportSink = {
      async write(): Promise<void> { throw new Error('disco lleno'); },
    };
    await assert.rejects(probeConnectors(
      { targets: TARGETS },
      { transport: createFakeTransport(() => ({ status: 200, body: '{}' })), sink: brokenSink },
    ), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'report_failed'));
      assert.equal(error.message.includes('disco lleno'), false);
      return true;
    });
  });
});

describe('URLs del gateway', () => {
  it('compone la URL sin credenciales y rechaza segmentos peligrosos', () => {
    assert.equal(
      gatewayUrl('box', 'conn_box', '/files/mi nota.md'),
      'https://api.sprites.dev/v1/gateway/box/conn_box/files/mi%20nota.md',
    );
    const endpoint = resolveRemoteEndpoint(
      { kind: 'gateway', provider: 'pinecone', connectionId: 'conn_pc' }, '/indexes',
    );
    assert.deepEqual(endpoint.headers, { 'content-type': 'application/json' });
    assert.equal(endpoint.url, 'https://api.sprites.dev/v1/gateway/pinecone/conn_pc/indexes');

    for (const ref of [
      () => gatewayUrl('../box', 'conn_box', '/files'),
      () => gatewayUrl('..', 'conn_box', '/files'),
      () => gatewayUrl('box', '..', '/files'),
      () => gatewayUrl('box', 'conn/box', '/files'),
      () => gatewayUrl('box', 'conn_box', 'files'),
      () => gatewayUrl('box', 'conn_box', '/files\r\nx'),
    ]) {
      assert.throws(ref, (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    }
  });

  it('el modo token solo puede apuntar a una URL local con cabecera', () => {
    const endpoint = resolveRemoteEndpoint(
      { kind: 'token', baseUrl: 'http://127.0.0.1:8080/', token: 'token-falso-de-prueba' },
      '/archivos/nota.md',
    );
    assert.equal(endpoint.url, 'http://127.0.0.1:8080/archivos/nota.md');
    assert.equal(endpoint.headers['authorization'], 'Bearer token-falso-de-prueba');
    assert.throws(
      () => resolveRemoteEndpoint({ kind: 'token', baseUrl: 'no-es-url', token: 'x' }, '/a'),
      (error: unknown) => isSpriteRebuildError(error, 'invalid_input'),
    );
    assert.throws(
      () => resolveRemoteEndpoint({ kind: 'token', baseUrl: 'http://127.0.0.1', token: '' }, '/a'),
      (error: unknown) => isSpriteRebuildError(error, 'invalid_input'),
    );
  });
});
