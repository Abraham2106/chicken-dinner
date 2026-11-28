// Transporte falso y factoría de tarjetas para tests del paquete provenance.
// Se exporta como "./testing" (subpath) para no arrastrar código de I/O.
// Referencias consultadas:
//  - Gateway de connectors de Sprites: https://docs.fly.io/sprites/concepts/connectors
//    URL: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    (sin cabecera Authorization: el gateway identifica al Sprite y adjunta la credencial)
//    Listado: https://api.sprites.dev/v1/gateway/list
//  - Pinecone (charla): https://www.youtube.com/watch?v=6EHK5AZwXeA
//  - Pinecone (guía): https://www.pinecone.io/compare/best-knowledge-engine-platforms/

import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';
import type { ProvenanceCard } from './types.ts';

export function createStubTransport(
  handler: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): HttpTransport & { readonly requests: readonly HttpRequest[] } {
  const requests: HttpRequest[] = [];
  const stub = async (request: HttpRequest): Promise<HttpResponse> => {
    requests.push(request);
    return await handler(request);
  };
  Object.defineProperty(stub, 'requests', {
    get: (): readonly HttpRequest[] => [...requests],
    enumerable: true,
  });
  return stub as HttpTransport & { readonly requests: readonly HttpRequest[] };
}

export function makeCard(overrides: Partial<ProvenanceCard> = {}): ProvenanceCard {
  return {
    source: { id: 'src-1', sha1: 'a'.repeat(40), location: 'docs/politica.md' },
    toolRun: { runId: 'run-1', tool: 'box', model: 'gpt-5', provider: 'openai' },
    sprite: { sprite: 'sprite-1', permission: 'box:read' },
    observedAt: '2026-11-27T10:00:00Z',
    ...overrides,
  };
}
