// Fakes y utilidades de prueba. Exportado como
// "@chicken-dinner/http402/testing". Sin red real ni credenciales: todo corre
// en memoria o en un servidor node:http enlazado a 127.0.0.1.

import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Http402Error } from './errors.ts';
import { MPP_AUTHORIZATION_HEADER } from './mpp.ts';
import { X402_SIGNATURE_HEADER } from './x402.ts';
import type { MppOffer } from './mpp.ts';
import type { X402Offer } from './x402.ts';
import type { ApprovalFn, PaymentProof, PayerFn, PaymentRequest, PaymentScheme } from './types.ts';
import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';

export function proofFor(scheme: PaymentScheme, id: string, value: string = `firma-${id}`): PaymentProof {
  return {
    id,
    scheme,
    headerName: scheme === 'x402' ? X402_SIGNATURE_HEADER : MPP_AUTHORIZATION_HEADER,
    headerValue: value,
  };
}

export function createManualApproval(initial: boolean = false) {
  let decision = initial;
  const calls: PaymentRequest[] = [];
  const approval: ApprovalFn = (request) => {
    calls.push(request);
    return decision;
  };
  return {
    approval,
    calls,
    approve(): void {
      decision = true;
    },
    deny(): void {
      decision = false;
    },
    decide(value: boolean): void {
      decision = value;
    },
  };
}

export function createFakePayer(proofs: readonly PaymentProof[]) {
  const calls: PaymentRequest[] = [];
  let index = 0;
  const payer: PayerFn = (request) => {
    calls.push(request);
    const proof = proofs[index];
    if (proof === undefined) throw new Http402Error('payment_failed', 'no hay más pruebas configuradas');
    index += 1;
    return proof;
  };
  return { payer, calls };
}

export interface RecordingTransport {
  readonly transport: HttpTransport;
  readonly requests: HttpRequest[];
}

export function createRecordingTransport(
  handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): RecordingTransport {
  const requests: HttpRequest[] = [];
  return {
    requests,
    transport: async (request) => {
      requests.push(request);
      return handler(request);
    },
  };
}

export function createQueueTransport(responses: readonly HttpResponse[]) {
  const requests: HttpRequest[] = [];
  let index = 0;
  const transport: HttpTransport = async (request) => {
    requests.push(request);
    const response = responses[index];
    if (response === undefined) throw new Http402Error('transport', 'la cola de respuestas falsas se agotó');
    index += 1;
    return response;
  };
  return { transport, requests };
}

export function x402RequiredHeader(offers: readonly X402Offer[], x402Version: number = 2): string {
  return Buffer.from(JSON.stringify({ x402Version, accepts: offers }), 'utf8').toString('base64');
}

export function mppAuthenticateHeader(offers: readonly MppOffer[], realm: string = 'fly.io'): string {
  return `Payment ${Buffer.from(JSON.stringify({ realm, offers }), 'utf8').toString('base64')}`;
}

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface FakeResponse {
  readonly status: number;
  readonly body?: string;
  // Los handlers falsos pueden construir cabeceras con ramas que devuelven
  // undefined; no se envían al servidor, pero el tipo debe aceptarlas.
  readonly headers?: Readonly<Record<string, string | undefined>>;
}

export interface FakeServer {
  readonly url: string;
  readonly requests: FakeRequest[];
  close(): Promise<void>;
}

export async function startFakeServer(
  handler: (request: FakeRequest) => FakeResponse | Promise<FakeResponse>,
): Promise<FakeServer> {
  const requests: FakeRequest[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[name.toLowerCase()] = value;
      }
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      const request: FakeRequest = { method: req.method ?? 'GET', path, headers, body };
      requests.push(request);
      try {
        const response = await handler(request);
        const outgoing: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers ?? {})) {
          if (value !== undefined) outgoing[name] = value;
        }
        res.writeHead(response.status, outgoing);
        res.end(response.body ?? '');
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('fallo del servidor falso');
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
