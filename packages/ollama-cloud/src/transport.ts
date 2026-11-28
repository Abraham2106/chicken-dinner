// Transporte HTTP inyectable, sin dependencias de runtime.
// Docs Ollama: https://docs.ollama.com/api (https://ollama.com/api y /v1)
// Docs Sprites: https://ollama.com/blog/fly-io-sprites
//   gateway: https://api.sprites.dev/v1/gateway/ollama/<connection_id>/<path>
//   sin cabecera Authorization; el key nunca sale de la organización.
// El modo directo con token es solo para uso local (nunca dentro de un Sprite).

import { OllamaError } from './errors.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';
export const OLLAMA_CLOUD_BASE = 'https://ollama.com';

export interface HttpRequest {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: AsyncIterable<Uint8Array>;
}

// Contrato único para JSON y para streaming: el llamador decide si consume
// el cuerpo completo o lo recorre en trozos.
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export type OllamaAuth =
  | { readonly kind: 'token'; readonly token: string; readonly baseUrl?: string }
  | { readonly kind: 'gateway'; readonly connectionId: string };

export interface RemoteEndpoint {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function resolveEndpoint(provider: string, auth: OllamaAuth): RemoteEndpoint {
  if (!SEGMENT.test(provider)) throw new OllamaError('invalid_request', 'proveedor inválido');
  if (auth.kind === 'gateway') {
    if (!SEGMENT.test(auth.connectionId)) {
      throw new OllamaError('invalid_request', 'connectionId inválido');
    }
    return {
      baseUrl: `${SPRITES_GATEWAY_BASE}/${provider}/${auth.connectionId}`,
      headers: { 'content-type': 'application/json' },
    };
  }
  if (auth.token.length === 0) {
    throw new OllamaError('invalid_request', 'el token no puede estar vacío');
  }
  let parsed: URL;
  try {
    parsed = new URL(auth.baseUrl ?? OLLAMA_CLOUD_BASE);
  } catch (cause) {
    throw new OllamaError('invalid_request', 'baseUrl no es una URL válida', { cause });
  }
  if (parsed.host === 'api.sprites.dev') {
    throw new OllamaError('invalid_request', 'el modo token no puede apuntar al gateway de Sprites');
  }
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    // Solo modo directo: en gateway jamás se añade Authorization.
    headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
  };
}

export function fetchTransport(fetchImpl: typeof fetch = fetch): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const init: RequestInit = {
      method: request.method,
      headers: { ...request.headers },
    };
    if (request.body !== undefined) init.body = request.body;
    if (request.signal !== undefined) init.signal = request.signal;
    let response: Response;
    try {
      response = await fetchImpl(request.url, init);
    } catch (cause) {
      throw new OllamaError('transport', `fallo de red con ${safeHost(request.url)}`, { cause });
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return {
      status: response.status,
      headers,
      body: response.body === null ? emptyBody() : iterateStream(response.body),
    };
  };
}

function emptyBody(): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array> {
      yield new Uint8Array(0);
    },
  };
}

async function* iterateStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value !== undefined) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

// Un fallo de red al leer el cuerpo también debe ser un OllamaError: los
// streams se consumen en el llamador y fetch solo envuelve la petición.
export async function* safeBody(body: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  try {
    for await (const chunk of body) yield chunk;
  } catch (cause) {
    if (cause instanceof OllamaError) throw cause;
    throw new OllamaError('transport', 'fallo al leer el cuerpo de la respuesta', { cause });
  }
}

export async function readAllText(body: AsyncIterable<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let out = '';
  for await (const bytes of safeBody(body)) out += decoder.decode(bytes, { stream: true });
  return out + decoder.decode();
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'host desconocido';
  }
}
