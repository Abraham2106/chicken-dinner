// Utilidades para probar los clientes sin red: transportes falsos que
// registran peticiones y responden con JSON determinista.

import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';

export interface RecordingTransport {
  readonly transport: HttpTransport;
  readonly requests: readonly HttpRequest[];
}

export type FakeHandler = (
  request: HttpRequest,
  index: number,
) => HttpResponse | Promise<HttpResponse>;

export function recordingTransport(handler: FakeHandler): RecordingTransport {
  const requests: HttpRequest[] = [];
  return {
    requests,
    transport: async (request: HttpRequest): Promise<HttpResponse> => {
      requests.push(request);
      return handler(request, requests.length - 1);
    },
  };
}

export function jsonResponse(status: number, body: unknown): HttpResponse {
  return { status, body: JSON.stringify(body) };
}

export function constantTransport(response: HttpResponse): HttpTransport {
  return async (): Promise<HttpResponse> => response;
}
