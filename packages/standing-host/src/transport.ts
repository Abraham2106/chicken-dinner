import { createServer, type Server } from 'node:http';
import { isIP } from 'node:net';
import type { AgentRef } from '../../standing-core/src/index.ts';
import type { createHost } from './host.ts';
import type { HostRequest, HostTrace } from './host.ts';
import { summarizeOrigin } from './host.ts';
import { isAgent, isRecord } from './config.ts';

type Host = ReturnType<typeof createHost>;

function isLoopback(address: string): boolean {
  const ip = address.replace(/^::ffff:/i, '');
  return ip === 'localhost' || ip === '[::1]' || ip === '::1' || (isIP(ip) === 4 && ip.startsWith('127.'));
}

export function labelHttpResponse(trace: HostTrace, address: string | undefined): HostTrace {
  const origin = address && !isLoopback(address) ? 'real' : 'simulated';
  return summarizeOrigin({ ...trace, steps: trace.steps.map((step) => (step.name === 'Responds' || step.name === 'Responde')
    ? { ...step, origin, cause: origin === 'real' ? 'HTTP network connection' : 'local HTTP connection' }
    : step) });
}

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

export function parseHttpRequest(value: unknown): Omit<HostRequest, 'token'> {
  if (!isRecord(value) || Object.hasOwn(value, 'token')) throw new RequestError(400, 'invalid_request');
  const { visitor, service, requestText, interactionId, adopted, requestedTool, amountUsd } = value;
  if (!isAgent(visitor) || typeof service !== 'string' || !service.trim() ||
      typeof interactionId !== 'string' || !interactionId.trim() || typeof requestText !== 'string' ||
      (adopted !== undefined && typeof adopted !== 'boolean') ||
      (requestedTool !== undefined && requestedTool !== 'read' && requestedTool !== 'write') ||
      (amountUsd !== undefined && (typeof amountUsd !== 'number' || !Number.isFinite(amountUsd) || amountUsd <= 0))) {
    throw new RequestError(400, 'invalid_request');
  }
  return { visitor: { ownerId: visitor.ownerId, agentId: visitor.agentId }, service, requestText, interactionId, adopted, requestedTool, amountUsd };
}

export async function createHttpServer(host: Host, options: { port?: number; address?: string } = {}) {
  const bodyLimit = 65_536;
  const server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/health') return send(200, { status: 'ok' });
    if (request.method !== 'POST' || request.url !== '/request') return send(404, { error: 'not_found' });
    const token = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) return send(401, { error: 'invitation_required' });
    if (Number(request.headers['content-length']) > bodyLimit) return send(413, { error: 'request_too_large' });
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > bodyLimit) return send(413, { error: 'request_too_large' });
        chunks.push(bytes);
      }
      const payload = parseHttpRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const trace = await host.handleRequest({ ...payload, token });
      send(200, labelHttpResponse(trace, request.socket.remoteAddress));
    } catch (error) {
      if (error instanceof RequestError) send(error.status, { error: error.message });
      else if (error instanceof SyntaxError) send(400, { error: 'invalid_json' });
      else {
        // El cliente recibe un código genérico, pero la causa queda en el log del
        // service: un 500 sin rastro escondía, por ejemplo, el 402 de un proveedor.
        // Solo nombre, código y mensaje: los clientes no ponen credenciales en sus errores.
        const detail = error instanceof Error
          ? `${error.name}${'code' in error ? ` ${String((error as { code: unknown }).code)}` : ''}: ${error.message}`
          : 'error desconocido';
        console.error(`request_failed ${detail.slice(0, 500)}`);
        send(500, { error: 'request_failed' });
      }
    }
  });
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 8080, options.address ?? '0.0.0.0', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine the HTTP port');
  return { port: address.port, close: () => new Promise<void>((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())) };
}

export function createHttpTransport({ hostUrl, timeoutMs = 15_000, fetcher = fetch }: {
  hostUrl: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}) {
  const url = new URL(hostUrl);
  const loopback = isLoopback(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
    throw new Error('hostUrl requires HTTPS or loopback HTTP, without credentials');
  }
  return {
    async send({ token, ...request }: HostRequest): Promise<HostTrace> {
      if (!token) throw new Error('An invitation is required');
      const body = JSON.stringify(request);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetcher(new URL('/request', url), {
            method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', connection: 'close' }, body,
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new RequestError(response.status, `Standing HTTP ${response.status}`);
          }
          return await response.json() as HostTrace;
        } catch (error) {
          const retryable = error instanceof TypeError ||
            (error instanceof DOMException && error.name === 'TimeoutError');
          if (!retryable || attempt === 1) throw error;
        }
      }
      throw new Error('HTTP attempts exhausted');
    },
  };
}
export function createSimulatedTransport(input: { host: Host; hostAgent: AgentRef }) {
  return {
    async send(request: HostRequest): Promise<HostTrace> {
      if (request.visitor.ownerId === input.hostAgent.ownerId) throw new Error('Simulated transport requires different owners');
      const trace = await input.host.handleRequest(request);
      trace.origin = 'simulated';
      trace.steps = trace.steps.map((step) => ({ ...step, origin: 'simulated' }));
      return trace;
    },
  };
}

export async function createLocalHttpServer(host: Host, options: { port?: number } = {}): Promise<{ server: Server; port: number; close(): Promise<void> }> {
  const server = createServer(async (request, response) => {
    response.setHeader('connection', 'close');
    if (request.method !== 'POST' || request.url !== '/request') {
      response.writeHead(404, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: 'not_found' })); return;
    }
    try {
      let body = ''; for await (const chunk of request) { body += chunk.toString(); if (body.length > 65_536) throw new RangeError('request_too_large'); }
      const payload = JSON.parse(body) as HostRequest;
      const trace = await host.handleRequest(payload);
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ...trace, origin: 'simulated', steps: trace.steps.map((step) => ({ ...step, origin: 'simulated' })) }));
    } catch (error) {
      response.writeHead(error instanceof SyntaxError ? 400 : error instanceof RangeError ? 413 : 500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: error instanceof SyntaxError ? 'invalid_json' : error instanceof RangeError ? 'request_too_large' : 'request_failed' }));
    }
  });
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? 0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); }); });
  const address = server.address();
  if (!address || typeof address === 'string') { await new Promise<void>((resolve) => server.close(() => resolve())); throw new Error('Could not determine the local port'); }
  return { server, port: address.port, close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}
