// Transporte HTTP inyectable para el cliente Decisions. Modos:
//  - gateway de Sprites: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    sin cabecera Authorization; el credencial nunca sale del gateway.
//  - token directo (sólo uso local): Authorization Bearer contra la URL base.
// Contrato del endpoint: https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request.md

import { DecisionError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';
export const DECISIONS_PATH = 'api/alpha/decisions';

export interface HttpRequest {
  readonly method: 'POST';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export type RemoteAuth =
  | { readonly kind: 'gateway'; readonly provider: string; readonly connectionId: string }
  | { readonly kind: 'token'; readonly baseUrl: string; readonly token: string };

export interface RemoteEndpoint {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;
const JSON_HEADERS = { 'content-type': 'application/json' } as const;

// El path por defecto (`api/alpha/decisions`) es relativo y tiene varias
// segmentos; `/v1` también es válido. Sólo se rechazan los segmentos de
// traversals y los caracteres que no pueden ir en una ruta de API.
function validApiPath(path: string): boolean {
  const relative = path.startsWith('/') ? path.slice(1) : path;
  if (relative.length === 0) return true;
  return relative.split('/').every((segment) => segment !== '.' && segment !== '..' && SEGMENT.test(segment));
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    let response: Response;
    try {
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: { ...request.headers },
        body: request.body,
      });
    } catch (cause) {
      throw new DecisionError('transport', 'fallo de red al llamar a Decisions', { cause });
    }
    return { status: response.status, body: await response.text() };
  };
}

export function resolveEndpoint(auth: RemoteAuth, path: string = DECISIONS_PATH): RemoteEndpoint {
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.provider) || !SEGMENT.test(auth.connectionId)) {
      throw new DecisionError('invalid_option', 'provider o connectionId inválidos');
    }
    return {
      url: `${SPRITES_GATEWAY_BASE}/${auth.provider}/${auth.connectionId}/${path}`,
      headers: { ...JSON_HEADERS },
    };
  }
  if (auth.token.length === 0) throw new DecisionError('invalid_option', 'el token no puede estar vacío');
  if (!validApiPath(path)) throw new DecisionError('invalid_option', 'ruta inválida');
  let base: string;
  try {
    base = new URL(auth.baseUrl).href.replace(/\/+$/, '');
  } catch (cause) {
    throw new DecisionError('invalid_option', 'baseUrl no es una URL válida', { cause });
  }
  return {
    url: `${base}/${path}`,
    headers: { ...JSON_HEADERS, authorization: `Bearer ${auth.token}` },
  };
}
