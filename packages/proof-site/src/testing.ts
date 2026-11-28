// Fakes de prueba exportados como "@chicken-dinner/proof-site/testing".
// Los servidores son node:http reales en 127.0.0.1:0: no se simula el
// protocolo, solo se sustituye el origen de los hechos por datos en memoria.

import { fail } from './errors.ts';
import { listenHttp, sendJson } from './http.ts';
import type { HttpRequest, HttpResponse, HttpTransport, ListeningServer } from './http.ts';
import { createProofSiteHandler } from './server.ts';
import type { ProofSiteServerOptions } from './server.ts';
import type { FactsDocument, FactsSource, RequestHandler } from './types.ts';

export const FIXTURE_AS_OF = '2026-11-27T12:00:00.000Z';

export const FIXTURE_FAILURE = {
  expected: 'La suite termina con 0 fallos',
  observed: '2 tests fallidos: conector sin respuesta',
  reason: 'El gateway devolvió HTTP 503 durante la corrida',
} as const;

export const FIXTURE_INJECTION_FAILURE = {
  expected: '<script>no se muestra</script>',
  observed: '<script>observado real</script>',
  reason: 'Salida sin escapar en el prototipo',
} as const;

export function validFactsFixture(): FactsDocument {
  return {
    schema: 1,
    project: 'Agente de accion de gracias',
    asOf: FIXTURE_AS_OF,
    facts: [
      {
        id: 'h-01',
        claim: 'El agente corre en un Sprite de Fly.io',
        status: 'verificado',
        budgets: ['10m', '60s', '3m'],
        evidence: [{
          kind: 'test',
          ref: 'test/sprite-runtime.test.ts',
          detail: 'El test comprueba el service contra un socket falso',
          observedAt: '2026-11-27T11:58:00.000Z',
        }],
      },
      {
        id: 'h-02',
        claim: 'El conector de Box publica el archivo',
        status: 'fallido',
        budgets: ['60s', '3m', '10m'],
        evidence: [{
          kind: 'comando',
          ref: 'node --test packages/box/test/',
          detail: 'Salida capturada de la corrida fallida',
          observedAt: '2026-11-27T11:59:00.000Z',
        }],
        failure: FIXTURE_FAILURE,
      },
      {
        id: 'h-03',
        claim: 'La prueba de Pinecone está lista',
        status: 'pendiente',
        budgets: ['3m', '10m'],
        evidence: [],
      },
      {
        id: 'h-04',
        claim: 'El demo está publicado',
        status: 'verificado',
        budgets: ['10m'],
        evidence: [{
          kind: 'url',
          ref: 'https://example.invalid/demo',
          detail: 'Enlace verificado en la corrida de evidencia',
          observedAt: '2026-11-27T11:57:00.000Z',
        }],
      },
      {
        id: 'h-05',
        claim: 'El HTML escapa la salida',
        status: 'fallido',
        budgets: ['10m'],
        evidence: [{
          kind: 'archivo',
          ref: 'src/render.ts',
          detail: 'Revisión del renderizador',
          observedAt: '2026-11-27T11:56:00.000Z',
        }],
        failure: FIXTURE_INJECTION_FAILURE,
      },
      {
        id: 'h-06',
        claim: 'FACTS.json pasa la validación estricta',
        status: 'verificado',
        budgets: ['60s'],
        evidence: [{
          kind: 'test',
          ref: 'test/validate.test.ts',
          detail: '20 casos de rechazo y un caso válido',
          observedAt: '2026-11-27T11:55:00.000Z',
        }],
      },
    ],
    limitations: [
      'Sin connector real: los hechos se leen de un FACTS.json local',
      'La fecha mostrada es la declarada en FACTS.json; no se consulta el reloj del sistema',
    ],
  };
}

export function factsJsonFixture(): string {
  return JSON.stringify(validFactsFixture());
}

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
}

export interface FakeProofSite extends ListeningServer {
  readonly requests: readonly RecordedRequest[];
}

export async function startFakeProofSiteServer(
  document: FactsDocument,
  options: Pick<ProofSiteServerOptions, 'host' | 'port'> = {},
): Promise<FakeProofSite> {
  const handler = createProofSiteHandler(document);
  const requests: RecordedRequest[] = [];
  const recording: RequestHandler = (req, res) => {
    const rawPath = req.url ?? '/';
    const query = rawPath.indexOf('?');
    requests.push({ method: req.method ?? 'GET', path: query === -1 ? rawPath : rawPath.slice(0, query) });
    handler(req, res);
  };
  const server = await listenHttp(recording, options.host, options.port);
  return { ...server, requests };
}

export interface FakeFactsServer extends ListeningServer {
  readonly factsUrl: string;
  readonly hits: number;
}

export interface FakeFactsServerOptions {
  readonly status?: number;
  readonly contentType?: string;
  readonly host?: string;
  readonly port?: number;
}

// Sirve el JSON crudo por HTTP para probar `createHttpFactsSource` con el
// transporte real (y también con un transporte inyectado que captura).
export async function startFakeFactsServer(
  body: string,
  options: FakeFactsServerOptions = {},
): Promise<FakeFactsServer> {
  const status = options.status ?? 200;
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    fail('invalid_option', 'options.status: se esperaba un código HTTP entero', { path: 'options.status' });
  }
  let hits = 0;
  const handler: RequestHandler = (req, res) => {
    hits += 1;
    if (status < 200 || status >= 300) {
      sendJson(res, status, { error: 'fake_failure', code: 'remote', message: 'FACTS.json no disponible' });
      return;
    }
    res.statusCode = status;
    res.setHeader('Content-Type', options.contentType ?? 'application/json; charset=utf-8');
    res.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')));
    res.end(req.method === 'HEAD' ? '' : body);
  };
  const server = await listenHttp(handler, options.host, options.port);
  return { ...server, factsUrl: `${server.url}/FACTS.json`, get hits() { return hits; } };
}

export interface RecordingTransport {
  readonly transport: HttpTransport;
  readonly calls: readonly HttpRequest[];
}

export function recordingTransport(
  responder?: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): RecordingTransport {
  const calls: HttpRequest[] = [];
  return {
    transport: async (request: HttpRequest): Promise<HttpResponse> => {
      calls.push(request);
      if (responder === undefined) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: new TextEncoder().encode(factsJsonFixture()),
        };
      }
      return await responder(request);
    },
    get calls(): readonly HttpRequest[] {
      return calls;
    },
  };
}

export function failingSource(error: unknown): FactsSource {
  return {
    name: 'fallido',
    load: async () => {
      throw error;
    },
  };
}
