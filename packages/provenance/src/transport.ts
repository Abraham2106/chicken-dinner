// Transporte HTTP inyectable, local al módulo, para el paquete provenance.
// Referencias consultadas:
//  - Gateway de connectors de Sprites: https://docs.fly.io/sprites/concepts/connectors
//    URL: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    (sin cabecera Authorization: el gateway identifica al Sprite y adjunta la credencial)
//    Listado: https://api.sprites.dev/v1/gateway/list
//  - Pinecone (charla): https://www.youtube.com/watch?v=6EHK5AZwXeA
//  - Pinecone (guía): https://www.pinecone.io/compare/best-knowledge-engine-platforms/

import { ProvenanceError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

export interface HttpRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

// Contrato de transporte: cualquier función que resuelve una petición HTTP.
// Los tests inyectan transportes falsos sin tocar la red.
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = { method: request.method, headers: { ...request.headers } };
    if (request.body !== undefined) init.body = request.body;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new ProvenanceError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    return { status: response.status, body: await response.text() };
  };
}

export type RemoteAuth =
  | { readonly kind: 'gateway'; readonly connectionId: string }
  | { readonly kind: 'token'; readonly baseUrl: string; readonly token: string };

export interface RemoteEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

// Resuelve la URL base y las cabeceras según el modo de autenticación.
// El modo token es SOLO para desarrollo local y tests: dentro de un Sprite se usa gateway.
// Ninguna credencial está escrita en el código: el gateway la adjunta, el token se inyecta.
export function resolveEndpoint(provider: string, auth: RemoteAuth): RemoteEndpoint {
  if (!SEGMENT.test(provider)) throw new ProvenanceError('invalid_option', 'proveedor inválido');
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) {
      throw new ProvenanceError('invalid_option', 'connectionId inválido');
    }
    const baseUrl = `${SPRITES_GATEWAY_BASE}/${provider}/${auth.connectionId}`;
    return { baseUrl, headers: { 'content-type': 'application/json' } };
  }
  if (auth.token.length === 0) {
    throw new ProvenanceError('invalid_option', 'el token no puede estar vacío');
  }
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl);
  } catch (cause) {
    throw new ProvenanceError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  const baseUrl = parsed.href.replace(/\/+$/, '');
  return {
    baseUrl,
    headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
  };
}

// Un error HTTP es un error: nunca se convierte en "no" ni en una lista vacía.
// El cuerpo NO se incluye en el mensaje porque podría contener secretos.
export function requireOk(response: HttpResponse, context?: string): HttpResponse {
  if (response.status < 200 || response.status >= 300) {
    const where = context === undefined ? '' : ` (${context})`;
    throw new ProvenanceError('remote', `respuesta HTTP ${response.status}${where}`, {
      status: response.status,
    });
  }
  return response;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
