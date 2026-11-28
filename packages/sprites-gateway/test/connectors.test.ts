import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import { fetchTransport } from '../src/http.ts';
import { startFakeServer } from '../src/testing.ts';
import {
  findConnector,
  listConnectors,
  parseGatewayList,
  permissionFor,
} from '../src/connectors.ts';
import { UsageLedger } from '../src/usage.ts';

const CONNECTED = {
  display_name: 'GitHub',
  provider: 'github',
  gateway_base_url: 'https://api.sprites.dev/v1/gateway/github/conn_1',
  usage_snippet: 'curl https://api.sprites.dev/v1/gateway/github/conn_1/user',
  scopes: 'repo,read:org',
};

describe('parseo del listado del gateway', () => {
  it('separa conectores listos, proveedores sin configurar y scopes pendientes', () => {
    const list = parseGatewayList({
      connections: [
        CONNECTED,
        {
          display_name: 'Ollama Cloud',
          gateway_base_url: 'https://api.sprites.dev/v1/gateway/ollama/conn_o/v1',
        },
      ],
      providers: [
        { display_name: 'Slack', provider: 'slack', setup_url: 'https://api.sprites.dev/setup/slack' },
        { display_name: 'Box', provider: 'box', request_scopes_url: 'https://api.sprites.dev/scopes/box' },
      ],
    });
    assert.equal(list.connected.length, 2);
    assert.equal(list.connected[0]?.provider, 'github');
    assert.equal(list.connected[0]?.displayName, 'GitHub');
    assert.equal(list.connected[0]?.connectionId, 'conn_1');
    assert.equal(list.connected[0]?.scopes, 'repo,read:org');
    assert.equal(list.connected[0]?.usageSnippet?.startsWith('curl'), true);
    assert.equal(list.connected[1]?.provider, 'ollama');
    assert.equal(list.connected[1]?.connectionId, 'conn_o');
    assert.equal(list.available[0]?.provider, 'slack');
    assert.equal(list.available[0]?.setupUrl, 'https://api.sprites.dev/setup/slack');
    assert.equal(list.needsScopes[0]?.provider, 'box');
  });

  it('acepta variantes camelCase y no duplica proveedores', () => {
    const list = parseGatewayList({
      connections: [{ gatewayBaseUrl: 'https://api.sprites.dev/v1/gateway/github/conn_1' }],
      available_providers: [{ provider: 'github', setupUrl: 'https://api.sprites.dev/setup/github' }],
      available: [{ name: 'tavily', setupUrl: 'https://api.sprites.dev/setup/tavily' }],
    });
    assert.equal(list.connected.length, 1);
    assert.equal(list.available.length, 1);
    assert.equal(list.available[0]?.provider, 'tavily');
  });

  it('id se interpreta como connection id, no como proveedor', () => {
    const list = parseGatewayList({
      connections: [{ id: 'conn_abc123', provider: 'github', gateway_base_url: 'https://api.sprites.dev/v1/gateway/github/conn_abc123/user' }],
    });
    assert.equal(list.connected[0]?.provider, 'github');
    assert.equal(list.connected[0]?.connectionId, 'conn_abc123');
  });

  it('un cuerpo desconocido o malformado es error de parseo, no lista vacía', () => {
    assert.throws(() => parseGatewayList('nada'), GatewayError);
    assert.throws(() => parseGatewayList({ status: 'ok' }), GatewayError);
    assert.throws(() => parseGatewayList({ connections: null }), GatewayError);
    assert.throws(() => parseGatewayList({ connections: {} }), GatewayError);
    assert.throws(() => parseGatewayList({ connections: [{}] }), GatewayError);
    assert.throws(() => parseGatewayList({ connections: [{ gateway_base_url: 'no-es-url' }] }), GatewayError);
    const empty = parseGatewayList({ connections: [] });
    assert.equal(empty.connected.length, 0);
    assert.equal(empty.available.length, 0);
  });
});

describe('listConnectors', () => {
  it('llama a /v1/gateway/list sin Authorization y registra el uso', async () => {
    let seenAuth: string | undefined;
    let seenUrl: string | undefined;
    const server = await startFakeServer((req, res) => {
      seenAuth = req.headers['authorization'];
      seenUrl = req.url;
      res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-list' });
      res.end(JSON.stringify({ connections: [CONNECTED] }));
    });
    try {
      const ledger = new UsageLedger();
      const list = await listConnectors({
        url: `${server.url}/v1/gateway/list`,
        transport: fetchTransport(),
        ledger,
        retry: { maxAttempts: 1 },
      });
      assert.equal(list.connected[0]?.provider, 'github');
      assert.equal(seenAuth, undefined);
      assert.equal(seenUrl, '/v1/gateway/list');
      const record = ledger.entries[0];
      assert.equal(record?.provider, 'gateway');
      assert.equal(record?.route, '/list');
      assert.equal(record?.requestId, 'req-list');
      assert.equal(record?.status, 200);
    } finally {
      await server.close();
    }
  });

  it('un 500 se lanza como error tipado con request id', async () => {
    const server = await startFakeServer((_req, res) => {
      res.writeHead(500, { 'x-request-id': 'req-500' });
      res.end('{"error":"gateway caído"}');
    });
    try {
      await assert.rejects(
        listConnectors({
          url: `${server.url}/v1/gateway/list`,
          transport: fetchTransport(),
          retry: { maxAttempts: 1 },
        }),
        (error: unknown) => {
          assert.ok(error instanceof GatewayError);
          assert.equal(error.code, 'server');
          assert.equal(error.status, 500);
          assert.equal(error.requestId, 'req-500');
          return true;
        },
      );
    } finally {
      await server.close();
    }
  });
});

describe('pedir permiso al humano', () => {
  const list = parseGatewayList({
    connections: [CONNECTED],
    providers: [
      { provider: 'slack', setup_url: 'https://api.sprites.dev/setup/slack' },
      { provider: 'box', request_scopes_url: 'https://api.sprites.dev/scopes/box' },
    ],
  });

  it('no pide permiso para un conector ya listo', () => {
    assert.equal(permissionFor(list, 'github'), null);
    assert.equal(findConnector(list, 'github')?.provider, 'github');
  });

  it('devuelve la URL de configuración o la de scopes', () => {
    const setup = permissionFor(list, 'slack');
    assert.equal(setup?.kind, 'setup');
    assert.equal(setup?.url, 'https://api.sprites.dev/setup/slack');
    assert.equal(setup?.message.includes('https://api.sprites.dev/setup/slack'), true);
    const scopes = permissionFor(list, 'box');
    assert.equal(scopes?.kind, 'scopes');
    assert.equal(scopes?.url, 'https://api.sprites.dev/scopes/box');
    assert.equal(permissionFor(list, 'desconocido'), null);
  });
});
