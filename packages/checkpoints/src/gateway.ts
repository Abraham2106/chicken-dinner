// Cliente HTTP de checkpoints por el gateway de Sprites. El gateway identifica
// al Sprite: NO se envía cabecera Authorization ni se manipula ningún token.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints
// (el socket de gestión expone GET /v1/checkpoints y POST /v1/checkpoint,
// que streamed progreso en NDJSON; el resto de rutas se documentan como
// supuestos no verificados en README.md).
// Formato del gateway: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>

import {
  CheckpointError,
  assertValidCheckpointId,
  type CheckpointControl,
  type CheckpointInfo,
  type CreateInput,
  type ListOptions,
} from './port.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';

const SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;

export interface HttpRequest {
  readonly method: 'GET' | 'POST';
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

// Transporte por defecto: sin autorización. Si el transporte inyectado intenta
// añadirla, se rechaza antes de hacer la petición.
export const fetchTransport: HttpTransport = async (request) => {
  for (const key of Object.keys(request.headers)) {
    if (key.toLowerCase() === 'authorization') {
      throw new CheckpointError('invalid', 'el modo gateway no acepta cabecera Authorization');
    }
  }
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: { ...request.headers },
      body: request.body === undefined ? undefined : new Uint8Array(request.body),
    });
  } catch (cause) {
    throw new CheckpointError('transport', `fallo de red en ${request.method} ${request.url.pathname}`, { cause });
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return {
    status: response.status,
    headers,
    body: new Uint8Array(await response.arrayBuffer()),
  };
};

function validateSegment(value: string, label: string): void {
  if (!SEGMENT_PATTERN.test(value) || value === '.' || value === '..') {
    throw new CheckpointError('invalid', `${label} inválido`);
  }
}

// Construye la URL del gateway y valida que la ruta no traverse directorios.
export function gatewayUrl(provider: string, connectionId: string, path: string): URL {
  validateSegment(provider, 'provider');
  validateSegment(connectionId, 'connection_id');
  if (!path.startsWith('/') || path.includes('?') || path.includes('#') || path.includes('\\')) {
    throw new CheckpointError('invalid', 'la ruta del gateway debe empezar por / y no llevar ?, # ni \\');
  }
  for (const raw of path.split('/')) {
    if (raw === '') continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch (cause) {
      throw new CheckpointError('invalid', 'escape % inválido en la ruta', { cause });
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      throw new CheckpointError('invalid', 'la ruta del gateway no puede traversar');
    }
  }
  return new URL(`${SPRITES_GATEWAY_BASE}/${provider}/${connectionId}${path}`);
}

function classify(status: number): CheckpointError['code'] {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 400 || status === 405 || status === 409 || status === 422) return 'invalid';
  return 'transport';
}

function textOf(body: Uint8Array): string {
  return new TextDecoder().decode(body);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new CheckpointError('parse', 'respuesta JSON inválida del gateway', { cause });
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(item: JsonObject, ...keys: readonly string[]): unknown {
  for (const key of keys) {
    if (item[key] !== undefined && item[key] !== null) return item[key];
  }
  return null;
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function idFrom(value: unknown): string | null {
  if (typeof value === 'string') {
    const match = /^(v\d+|auto-[A-Za-z0-9_.-]+)$/.exec(value.trim());
    return match?.[1] ?? null;
  }
  if (isObject(value)) {
    for (const candidate of [pick(value, 'id', 'version', 'checkpoint_id', 'checkpointId', 'version_id'), pick(value, 'checkpoint')]) {
      const found = idFrom(candidate);
      if (found !== null) return found;
    }
  }
  return null;
}

// Acepta JSON único o NDJSON (progress + evento final). Un cuerpo vacío o sin
// evento con ID es error de parseo: nunca se devuelve un ID inventado.
export function parseCreateResponse(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') throw new CheckpointError('unexpected_output', 'POST /v1/checkpoint devolvió cuerpo vacío');
  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim() !== '');
  const events: unknown[] = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as unknown);
    } catch (cause) {
      throw new CheckpointError('parse', 'respuesta NDJSON inválida del checkpoint', { cause });
    }
  }
  for (const event of events) {
    if (isObject(event)) {
      const error = pick(event, 'error', 'message');
      if (event.ok === false && error !== null) {
        throw new CheckpointError('transport', `el gateway rechazó el checkpoint: ${String(error).slice(0, 200)}`);
      }
    }
    const id = idFrom(event);
    if (id !== null) return id;
  }
  throw new CheckpointError('parse', 'la respuesta del checkpoint no incluye ID de versión');
}

export function parseCheckpointResponse(payload: unknown): readonly CheckpointInfo[] {
  const items: unknown[] = Array.isArray(payload)
    ? payload
    : isObject(payload)
      ? (Array.isArray(pick(payload, 'checkpoints', 'versions', 'items'))
          ? pick(payload, 'checkpoints', 'versions', 'items') as unknown[]
          : [payload])
      : [];
  if (!Array.isArray(items)) throw new CheckpointError('parse', 'formato desconocido en /v1/checkpoints');
  const out: CheckpointInfo[] = [];
  for (const item of items) {
    if (!isObject(item)) throw new CheckpointError('parse', 'item de checkpoints no es un objeto');
    const id = idFrom(item);
    if (id === null) throw new CheckpointError('parse', 'item de checkpoints sin ID recognoscible');
    out.push({
      id,
      comment: asText(pick(item, 'comment', 'comentario', 'description', 'message')),
      createdAt: asText(pick(item, 'created_at', 'createdAt', 'timestamp')),
      automatic: id.startsWith('auto-') || item.automatic === true || item.auto === true,
      raw: JSON.stringify(item),
    });
  }
  return out;
}

export interface GatewayControlOptions {
  readonly provider: string;
  readonly connectionId: string;
  readonly transport?: HttpTransport;
  readonly baseUrl?: string;
}

export function createGatewayControl(options: GatewayControlOptions): CheckpointControl {
  const transport = options.transport ?? fetchTransport;
  const urlFor = (path: string, query?: Readonly<Record<string, string>>): URL => {
    const url = gatewayUrl(options.provider, options.connectionId, path);
    if (query !== undefined) {
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    }
    if (options.baseUrl !== undefined) {
      const base = new URL(options.baseUrl);
      url.protocol = base.protocol;
      url.host = base.host;
    }
    return url;
  };

  async function request(
    method: 'GET' | 'POST',
    path: string,
    body?: string,
    query?: Readonly<Record<string, string>>,
  ): Promise<string> {
    const headers: Record<string, string> = { accept: 'application/json' };
    let payload: Uint8Array | undefined;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = new TextEncoder().encode(body);
    }
    const response = await transport({ method, url: urlFor(path, query), headers, body: payload });
    if (response.status < 200 || response.status >= 300) {
      const detail = textOf(response.body).trim().slice(0, 200);
      throw new CheckpointError(
        classify(response.status),
        `${method} ${path}: HTTP ${response.status}${detail ? ` (${detail})` : ''}`,
        { status: response.status },
      );
    }
    return textOf(response.body);
  }

  return {
    name: 'gateway',
    async create(input: CreateInput) {
      if (input.comment.trim() === '') {
        throw new CheckpointError('invalid', 'un checkpoint debe tener comentario');
      }
      const text = await request('POST', '/v1/checkpoint', JSON.stringify({ comment: input.comment }));
      const id = parseCreateResponse(text);
      return { id, comment: input.comment, createdAt: null, automatic: id.startsWith('auto-'), raw: text };
    },
    async list(listOptions: ListOptions = {}) {
      const query = listOptions.includeAuto === true ? { include_auto: 'true' } : undefined;
      const text = await request('GET', '/v1/checkpoints', undefined, query);
      if (text.trim() === '') throw new CheckpointError('unexpected_output', 'GET /v1/checkpoints devolvió cuerpo vacío');
      return parseCheckpointResponse(parseJson(text));
    },
    async restore(id: string) {
      assertValidCheckpointId(id);
      const raw = await request('POST', `/v1/checkpoint/${encodeURIComponent(id)}/restore`);
      return { raw };
    },
  };
}
