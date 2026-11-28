import { createServer, type Server } from 'node:http';
import type { AgentRef } from '../../standing-core/src/index.ts';
import type { createHost } from './host.ts';
import type { HostRequest, HostTrace } from './host.ts';

type Host = ReturnType<typeof createHost>;
export function createSimulatedTransport(input: { host: Host; hostAgent: AgentRef }) {
  return {
    async send(request: HostRequest): Promise<HostTrace> {
      if (request.visitor.ownerId === input.hostAgent.ownerId) throw new Error('El transporte simulado requiere dueños distintos');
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
  if (!address || typeof address === 'string') { await new Promise<void>((resolve) => server.close(() => resolve())); throw new Error('No se pudo obtener el puerto local'); }
  return { server, port: address.port, close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}
