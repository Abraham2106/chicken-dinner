import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import { fetchTransport, type HttpTransport } from '../src/http.ts';
import {
  createManualClock,
  failWith,
  respond,
  scriptedTransport,
  startFakeServer,
} from '../src/testing.ts';
import {
  DEFAULT_TIMEOUT_MS,
  DirectTransport,
  GatewayTransport,
  SPRITES_GATEWAY_BASE,
  directEndpoint,
  gatewayEndpoint,
  normalizeRoute,
  type ClientOptions,
} from '../src/transport.ts';
import { UsageLedger } from '../src/usage.ts';
import { runTransportContract, type ContractFactory } from './contract.ts';

const gatewayFactory: ContractFactory = (options: ClientOptions & { transport: HttpTransport }) =>
  new GatewayTransport('github', 'conn_1', options);

const directFactory: ContractFactory = (options: ClientOptions & { transport: HttpTransport }) =>
  new DirectTransport('http://localhost:8080', 'test-token', options);

runTransportContract('GatewayTransport', gatewayFactory);
runTransportContract('DirectTransport', directFactory);

describe('construcción de endpoints', () => {
  it('el gateway no lleva Authorization y el token directo sí', () => {
    const gateway = gatewayEndpoint('github', 'conn_1');
    assert.equal(gateway.baseUrl, `${SPRITES_GATEWAY_BASE}/github/conn_1`);
    assert.equal(gateway.headers['authorization'], undefined);
    assert.equal(gateway.mode, 'gateway');
    const direct = directEndpoint('http://localhost:1234/api/', 'test-token');
    assert.equal(direct.baseUrl, 'http://localhost:1234/api');
    assert.equal(direct.headers['authorization'], 'Bearer test-token');
    assert.equal(direct.mode, 'direct');
  });

  it('rechaza segmentos inválidos, tokens vacíos y URLs no locales', () => {
    assert.throws(() => gatewayEndpoint('bad/provider', 'conn_1'), GatewayError);
    assert.throws(() => gatewayEndpoint('github', '../conn'), GatewayError);
    assert.throws(() => directEndpoint('http://localhost:1234', ''), GatewayError);
    assert.throws(() => directEndpoint('not-a-url', 't'), GatewayError);
    assert.throws(() => directEndpoint('https://api.ejemplo.test', 't'), GatewayError);
    assert.throws(() => directEndpoint('http://localhost:8080/api?token=abc', 't'), GatewayError);
    assert.throws(() => directEndpoint('http://user:clave@localhost:8080/api', 't'), GatewayError);
    assert.equal(directEndpoint('https://api.ejemplo.test', 't', { allowNonLoopback: true }).mode, 'direct');
    assert.equal(directEndpoint('http://[::1]:1234', 't').mode, 'direct');
  });

  it('valida rutas sin traversal ni inyección de query', () => {
    assert.equal(normalizeRoute('/repos/acme/issues'), '/repos/acme/issues');
    for (const bad of ['repos', '', '/../secret', '/a/./b', '/a?token=x', '/a#frag', '/a%2F..%2Fb', '/a\\b']) {
      assert.throws(() => normalizeRoute(bad), GatewayError, bad);
    }
  });

  it('el timeout por defecto es el documentado por el gateway', () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 120_000);
  });
});

describe('GatewayTransport contra servidor falso', () => {
  it('envía POST sin Authorization y con el cuerpo JSON', async () => {
    const server = await startFakeServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ method: req.method, auth: req.headers['authorization'] ?? null, body }));
      });
    });
    try {
      const rewrite: HttpTransport = (request) =>
        fetchTransport()({ ...request, url: request.url.replace(SPRITES_GATEWAY_BASE, server.url) });
      const transport = new GatewayTransport('github', 'conn_1', { transport: rewrite, retry: { maxAttempts: 1 } });
      const response = await transport.json<{ method: string; auth: string | null; body: string }>(
        '/repos/acme/issues',
        { method: 'POST', body: '{"title":"hola"}' },
      );
      assert.equal(response.method, 'POST');
      assert.equal(response.auth, null);
      assert.equal(response.body, '{"title":"hola"}');
    } finally {
      await server.close();
    }
  });

  it('el modo gateway rechaza intentar inyectar Authorization', async () => {
    const script = scriptedTransport([respond(200, 'ok')]);
    const transport = new GatewayTransport('github', 'conn_1', { transport: script.transport });
    await assert.rejects(
      transport.request('/repos', { headers: { authorization: 'Bearer robado' } }),
      (error: unknown) => error instanceof GatewayError && error.code === 'invalid',
    );
    assert.equal(script.calls.length, 0);
  });
});

describe('timeouts, abort y reintentos finos', () => {
  it('un timeout se tipa como timeout y se reintenta', async () => {
    const delays: number[] = [];
    let attempts = 0;
    const transport: HttpTransport = (request) =>
      new Promise((_resolve, reject) => {
        attempts += 1;
        request.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      timeoutMs: 5,
      retry: { maxAttempts: 2, baseDelayMs: 1, jitter: false },
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    await assert.rejects(
      client.request('/slow'),
      (error: unknown) => {
        assert.ok(error instanceof GatewayError);
        assert.equal(error.code, 'timeout');
        assert.equal(error.retryable, true);
        assert.equal(error.attempts, 2);
        return true;
      },
    );
    assert.equal(attempts, 2);
    assert.deepEqual(delays, [1]);
  });

  it('un abort de fetch por timeout se tipa como timeout aunque venga como aborted', async () => {
    const transport: HttpTransport = (request) =>
      new Promise((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new GatewayError('aborted', 'petición abortada')));
      });
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      timeoutMs: 5,
      retry: { maxAttempts: 2 },
      sleep: async () => undefined,
    });
    await assert.rejects(
      client.request('/slow'),
      (error: unknown) => {
        assert.ok(error instanceof GatewayError);
        assert.equal(error.code, 'timeout');
        assert.equal(error.attempts, 2);
        return true;
      },
    );
  });

  it('un abort externo gana aunque el transporte ignore AbortSignal', async () => {
    const transport: HttpTransport = () => new Promise<never>(() => undefined);
    const controller = new AbortController();
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      timeoutMs: 10_000,
      retry: { maxAttempts: 3 },
    });
    setTimeout(() => controller.abort(), 5);
    await assert.rejects(
      client.request('/colgado', { signal: controller.signal }),
      (error: unknown) => error instanceof GatewayError && error.code === 'aborted',
    );
  });

  it('una señal externa aborta sin llamar al transporte y sin reintentar', async () => {
    const script = scriptedTransport([respond(200, 'ok')]);
    const controller = new AbortController();
    controller.abort();
    const client = new GatewayTransport('github', 'conn_1', { transport: script.transport });
    await assert.rejects(
      client.request('/repos', { signal: controller.signal }),
      (error: unknown) => error instanceof GatewayError && error.code === 'aborted',
    );
    assert.equal(script.calls.length, 0);
  });

  it('usa Retry-After numérico antes que el backoff, con el techo por defecto', async () => {
    const script = scriptedTransport([
      respond(429, 'lento', { 'retry-after': '7' }),
      respond(200, 'ok'),
    ]);
    const delays: number[] = [];
    const client = new GatewayTransport('github', 'conn_1', {
      transport: script.transport,
      retry: { maxAttempts: 2, baseDelayMs: 1 },
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const result = await client.request('/limited');
    assert.equal(result.attempts, 2);
    assert.deepEqual(delays, [5_000]);
  });

  it('un Retry-After desproporcionado se limita a maxDelayMs', async () => {
    const script = scriptedTransport([
      respond(429, 'lento', { 'retry-after': '2592000' }),
      respond(200, 'ok'),
    ]);
    const delays: number[] = [];
    const client = new GatewayTransport('github', 'conn_1', {
      transport: script.transport,
      retry: { maxAttempts: 2, maxDelayMs: 5_000 },
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    assert.equal((await client.request('/limited')).status, 200);
    assert.deepEqual(delays, [5_000]);
  });

  it('el timeout se impone aunque el transport ignore AbortSignal', async () => {
    const transport: HttpTransport = () => new Promise<never>(() => undefined);
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      timeoutMs: 5,
      retry: { maxAttempts: 1 },
    });
    await assert.rejects(
      client.request('/colgado'),
      (error: unknown) => error instanceof GatewayError && error.code === 'timeout',
    );
  });

  it('un reloj defectuoso en el ledger no tapa el error de la API', async () => {
    const script = scriptedTransport([respond(401, 'no autorizado')]);
    const client = new GatewayTransport('github', 'conn_1', {
      transport: script.transport,
      retry: { maxAttempts: 1 },
      now: () => Number.NaN,
    });
    await assert.rejects(
      client.request('/denied'),
      (error: unknown) => error instanceof GatewayError && error.code === 'auth',
    );
  });

  it('un error de red pasajero se reintenta y un 401 nunca', async () => {
    const flaky = scriptedTransport([failWith(new Error('ECONNRESET')), respond(200, 'ok')]);
    const client = new GatewayTransport('github', 'conn_1', {
      transport: flaky.transport,
      retry: { maxAttempts: 2 },
      sleep: async () => undefined,
    });
    assert.equal((await client.request('/flaky')).status, 200);

    const denied = scriptedTransport([respond(401, 'no autorizado'), respond(200, 'nunca')]);
    const client2 = new GatewayTransport('github', 'conn_1', {
      transport: denied.transport,
      retry: { maxAttempts: 3 },
      sleep: async () => undefined,
    });
    await assert.rejects(
      client2.request('/denied'),
      (error: unknown) => error instanceof GatewayError && error.code === 'auth',
    );
    assert.equal(denied.calls.length, 1);
  });

  it('lee el request id del cuerpo cuando no hay cabecera', async () => {
    const script = scriptedTransport([respond(500, '{"request_id":"req-cuerpo"}')]);
    const client = new GatewayTransport('github', 'conn_1', {
      transport: script.transport,
      retry: { maxAttempts: 1 },
    });
    await assert.rejects(
      client.request('/roto'),
      (error: unknown) => error instanceof GatewayError && error.requestId === 'req-cuerpo',
    );
  });
});

describe('secretos y registro de uso', () => {
  it('el token directo no aparece en errores ni en el registro', async () => {
    const ledger = new UsageLedger();
    const token = 'no-debe-aparecer';
    const script = scriptedTransport([respond(403, 'forbidden')]);
    const client = new DirectTransport('http://localhost:9999', token, {
      transport: script.transport,
      retry: { maxAttempts: 1 },
      ledger,
    });
    let caught: unknown;
    try {
      await client.request('/privado', { query: { token: 'valor-del-query' } });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof GatewayError);
    assert.equal(caught.code, 'forbidden');
    assert.equal(caught.message.includes(token), false);
    assert.equal(JSON.stringify(caught.toJSON()).includes(token), false);
    assert.equal(JSON.stringify(ledger.toJSON()).includes(token), false);
    assert.equal(ledger.entries[0]?.route, '/privado');
    assert.equal(script.calls[0]?.url.includes('token=valor-del-query'), true);
  });

  it('mide ms con el reloj inyectado y cuenta bytes de ida y vuelta', async () => {
    const clock = createManualClock(1_000);
    const ledger = new UsageLedger();
    const transport: HttpTransport = async () => {
      clock.advance(12);
      return { status: 200, headers: {}, body: '{"ok":true}' };
    };
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      retry: { maxAttempts: 1 },
      ledger,
      now: clock.now,
    });
    await client.request('/medido', { body: '{"a":1}' });
    const record = ledger.entries[0];
    assert.ok(record !== undefined);
    assert.equal(record.ms, 12);
    assert.equal(record.bytes, 7 + 11);
    assert.equal(record.status, 200);
    assert.equal(record.at, new Date(1_012).toISOString());
  });

  it('una opción timeoutMs por llamada sustituye la del cliente', async () => {
    const transport: HttpTransport = (request) =>
      new Promise((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    const client = new GatewayTransport('github', 'conn_1', {
      transport,
      timeoutMs: 10_000,
      retry: { maxAttempts: 1 },
    });
    await assert.rejects(
      client.request('/lento', { timeoutMs: 5 }),
      (error: unknown) => error instanceof GatewayError && error.code === 'timeout',
    );
  });
});
