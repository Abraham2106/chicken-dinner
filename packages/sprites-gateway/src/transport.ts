// Transportes para conectores de Sprites. El modo gateway llama a
// https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path> sin
// cabecera Authorization: el gateway identifica al Sprite y adjunta la
// credencial. El modo directo (solo local, por defecto loopback) usa un token
// inyectado por el llamador; el token vive solo en la cabecera.
// Documentación oficial: https://docs.fly.io/sprites/concepts/connectors
// Errores del gateway: https://docs.fly.io/sprites/concepts/connectors#common-errors

import {
  GatewayError,
  classifyStatus,
  isRetryableCode,
} from './errors.ts';
import {
  fetchTransport,
  isAbortError,
  requestIdFrom,
  retryAfterMs,
  byteLength,
  type HttpMethod,
  type HttpTransport,
  type HttpResponse,
} from './http.ts';
import {
  backoffDelay,
  defaultRetryEnv,
  mergeRetryPolicy,
  type RetryEnv,
  type RetryPolicy,
} from './retry.ts';
import type { UsageLedger } from './usage.ts';

export const SPRITES_GATEWAY_BASE = 'https://api.sprites.dev/v1/gateway';
export const SPRITES_GATEWAY_LIST_URL = `${SPRITES_GATEWAY_BASE}/list`;
// El gateway corta las peticiones a los 120 s (documentación oficial).
export const DEFAULT_TIMEOUT_MS = 120_000;

const SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type TransportMode = 'gateway' | 'direct';

export interface Endpoint {
  readonly provider: string;
  readonly baseUrl: string;
  readonly mode: TransportMode;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ClientOptions {
  readonly transport?: HttpTransport;
  readonly retry?: Partial<RetryPolicy>;
  readonly timeoutMs?: number;
  readonly ledger?: UsageLedger;
  readonly sleep?: RetryEnv['sleep'];
  readonly random?: RetryEnv['random'];
  readonly now?: () => number;
}

export interface CallOptions {
  readonly method?: HttpMethod;
  readonly body?: string;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, string | number | boolean>;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface CallResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly requestId: string | null;
  readonly attempts: number;
  readonly durationMs: number;
  readonly ok: boolean;
}

export interface DirectTransportOptions extends ClientOptions {
  readonly allowNonLoopback?: boolean;
}

function validateSegment(value: string, label: string): void {
  if (!SEGMENT_PATTERN.test(value) || value === '.' || value === '..') {
    throw new GatewayError('invalid', `${label} inválido`);
  }
}

export function gatewayEndpoint(provider: string, connectionId: string): Endpoint {
  validateSegment(provider, 'provider');
  validateSegment(connectionId, 'connectionId');
  return {
    provider,
    baseUrl: `${SPRITES_GATEWAY_BASE}/${provider}/${connectionId}`,
    mode: 'gateway',
    headers: { 'content-type': 'application/json' },
  };
}

// Endpoint interno de descubrimiento: no lleva provider ni connection_id.
export function gatewayListEndpoint(): Endpoint {
  return {
    provider: 'gateway',
    baseUrl: SPRITES_GATEWAY_BASE,
    mode: 'gateway',
    headers: { 'content-type': 'application/json' },
  };
}

// Modo directo: pensado para desarrollo local. Se exige loopback salvo
// autorización explícita, para no convertir un token en una credencial
// transportada por la red sin el control del gateway.
export function directEndpoint(baseUrl: string, token: string, options: DirectTransportOptions = {}): Endpoint {
  if (token === '') throw new GatewayError('invalid', 'el token no puede estar vacío');
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch (cause) {
    throw new GatewayError('invalid', 'baseUrl no es una URL válida', { cause });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new GatewayError('invalid', 'baseUrl debe ser http o https');
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    throw new GatewayError('invalid', 'baseUrl no puede llevar userinfo, query ni fragmento');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!options.allowNonLoopback && !LOOPBACK_HOSTS.has(host) && !host.endsWith('.localhost')) {
    throw new GatewayError('invalid', 'el modo directo requiere una URL local (usa allowNonLoopback para salir de loopback)');
  }
  return {
    provider: parsed.hostname,
    baseUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''),
    mode: 'direct',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  };
}

export function normalizeRoute(route: string): string {
  if (route === '' || !route.startsWith('/')) {
    throw new GatewayError('invalid', 'la ruta debe empezar por /');
  }
  if (route.includes('?') || route.includes('#') || route.includes('\\')) {
    throw new GatewayError('invalid', 'la ruta no puede contener ?, # ni \\');
  }
  for (const raw of route.split('/')) {
    if (raw === '') continue;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      throw new GatewayError('invalid', 'la ruta tiene escape % inválido');
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      throw new GatewayError('invalid', 'la ruta no puede traversar directorios');
    }
  }
  return route;
}

function buildUrl(baseUrl: string, route: string, query: CallOptions['query']): string {
  const url = `${baseUrl}${route}`;
  if (query === undefined || Object.keys(query).length === 0) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, String(value));
  return `${url}?${params.toString()}`;
}

function copyHeaders(source: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) out[key.toLowerCase()] = value;
  return out;
}

interface TimeoutGuard {
  readonly signal: AbortSignal;
  readonly timedOut: () => boolean;
  readonly race: <T>(promise: Promise<T>) => Promise<T>;
  readonly dispose: () => void;
}

// Compone la señal externa con un timeout por intento. La señal alone no basta:
// un transporte inyectado puede ignorarla, así que la carrera con el temporizador
// impone el timeout igualmente. Si el llamador aborta, gana la señal externa.
function withTimeout(external: AbortSignal | undefined, timeoutMs: number): TimeoutGuard {
  const controller = new AbortController();
  let timedOut = false;
  let rejectTimeout: ((reason: unknown) => void) | undefined;
  let rejectAbort: ((reason: unknown) => void) | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    rejectTimeout = reject;
  });
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  // Si la petición se aborta antes de usar race, estas promesas nunca se
  // observan: las drenamos para no disparar unhandledRejection.
  void expired.catch(() => undefined);
  void aborted.catch(() => undefined);
  const onAbort = (): void => {
    controller.abort(external?.reason);
    rejectAbort?.(new GatewayError('aborted', 'petición abortada', { retryable: false }));
  };
  if (external !== undefined) {
    if (external.aborted) onAbort();
    else external.addEventListener('abort', onAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('timeout'));
      rejectTimeout?.(new GatewayError('timeout', 'timeout', { retryable: true }));
    }, timeoutMs);
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    race: <T,>(promise: Promise<T>): Promise<T> => Promise.race([promise, expired, aborted]),
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      external?.removeEventListener('abort', onAbort);
    },
  };
}

function withAttempts(error: GatewayError, attempts: number, cause?: unknown): GatewayError {
  return new GatewayError(error.code, error.message, {
    cause: cause ?? error.cause,
    status: error.status,
    requestId: error.requestId,
    retryable: error.retryable,
    attempts,
    retryAfterMs: error.retryAfterMs,
  });
}

export async function executeRequest(
  endpoint: Endpoint,
  routeInput: string,
  options: ClientOptions & CallOptions = {},
): Promise<CallResult> {
  const route = normalizeRoute(routeInput);
  const policy = mergeRetryPolicy(options.retry);
  const transport = options.transport ?? fetchTransport();
  const env: RetryEnv = {
    sleep: options.sleep ?? defaultRetryEnv.sleep,
    random: options.random ?? defaultRetryEnv.random,
  };
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const method = options.method ?? 'GET';
  const isAborted = (): boolean => options.signal?.aborted === true;
  const startedAt = now();
  let status = 0;
  let responseBody = '';
  let responseHeaders: Readonly<Record<string, string>> = {};
  let requestId: string | null = null;
  let success = false;
  let attemptsUsed = 0;

  try {
    for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      const guard = withTimeout(options.signal, timeoutMs);
      try {
        if (isAborted()) {
          throw new GatewayError('aborted', `${method} ${route}: petición abortada`, { retryable: false });
        }
        const headers: Record<string, string> = { ...endpoint.headers };
        for (const [key, value] of Object.entries(options.headers ?? {})) {
          const lower = key.toLowerCase();
          if (endpoint.mode === 'gateway' && lower === 'authorization') {
            throw new GatewayError('invalid', 'el modo gateway no acepta cabecera Authorization');
          }
          headers[lower] = value;
        }
        if (options.body !== undefined && headers['content-type'] === undefined) {
          headers['content-type'] = 'application/json';
        }
        const response: HttpResponse = await guard.race(transport({
          method,
          url: buildUrl(endpoint.baseUrl, route, options.query),
          headers,
          body: options.body,
          signal: guard.signal,
        }));
        if (isAborted()) {
          throw new GatewayError('aborted', `${method} ${route}: petición abortada`, { retryable: false });
        }
        if (guard.timedOut()) {
          throw new GatewayError('timeout', `${method} ${route}: timeout tras ${timeoutMs} ms`, { retryable: true });
        }
        status = response.status;
        responseHeaders = copyHeaders(response.headers);
        responseBody = response.body;
        requestId = requestIdFrom(responseHeaders, responseBody);
        if (status >= 200 && status < 300) {
          success = true;
          return {
            status,
            headers: responseHeaders,
            body: responseBody,
            requestId,
            attempts: attempt,
            durationMs: Math.max(0, Math.round(now() - startedAt)),
            ok: true,
          };
        }
        const code = classifyStatus(status);
        throw new GatewayError(code, `${method} ${route}: HTTP ${status}`, {
          status,
          requestId,
          retryable: isRetryableCode(code),
          attempts: attempt,
          retryAfterMs: policy.respectRetryAfter ? retryAfterMs(responseHeaders, now) : null,
        });
      } catch (cause) {
        if (isAborted() && !(cause instanceof GatewayError && cause.code === 'timeout')) {
          throw withAttempts(new GatewayError('aborted', `${method} ${route}: petición abortada`, { retryable: false }), attempt, cause);
        }
        let error: GatewayError;
        // Un fetch real aborta su señal al vencer el timeout y fetchTransport
        // lo reporta como "aborted". El timeout interno manda: es pasajero.
        if (guard.timedOut()) {
          error = new GatewayError('timeout', `${method} ${route}: timeout tras ${timeoutMs} ms`, {
            retryable: true,
            attempts: attempt,
            cause,
          });
        } else if (cause instanceof GatewayError) error = withAttempts(cause, attempt);
        else if (isAbortError(cause)) {
          throw withAttempts(new GatewayError('aborted', `${method} ${route}: petición abortada`, { retryable: false }), attempt, cause);
        } else {
          error = new GatewayError('transport', `${method} ${route}: fallo de red`, {
            retryable: true,
            attempts: attempt,
            cause,
          });
        }
        if (!error.retryable || attempt === policy.maxAttempts || isAborted()) throw error;
        const delay = error.retryAfterMs !== null && error.retryAfterMs > 0
          ? Math.min(error.retryAfterMs, policy.maxDelayMs)
          : backoffDelay(attempt, policy, env);
        await env.sleep(delay, options.signal);
      } finally {
        guard.dispose();
      }
    }
    throw new GatewayError('transport', 'sin intentos disponibles', { attempts: 0 });
  } finally {
    // El registro es best-effort: un reloj o ledger defectuoso no debe
    // reemplazar al error de la API que ya teníamos.
    try {
      const finishedAt = now();
      options.ledger?.record({
        provider: endpoint.provider,
        route,
        mode: endpoint.mode,
        bytes: byteLength(options.body ?? '') + byteLength(responseBody),
        ms: Number.isFinite(finishedAt) ? Math.max(0, Math.round(finishedAt - startedAt)) : 0,
        status,
        ok: success,
        attempts: attemptsUsed,
        requestId,
        at: Number.isFinite(finishedAt) ? new Date(finishedAt).toISOString() : new Date(0).toISOString(),
      });
    } catch {
      // Sin logs: el error primario es el único que importa al llamador.
    }
  }
}

export function jsonResult<T>(result: CallResult): T {
  if (!result.ok) {
    throw new GatewayError(classifyStatus(result.status), `HTTP ${result.status}`, {
      status: result.status,
      requestId: result.requestId,
      attempts: result.attempts,
    });
  }
  try {
    return JSON.parse(result.body) as T;
  } catch (cause) {
    throw new GatewayError('parse', 'respuesta JSON inválida', {
      cause,
      status: result.status,
      requestId: result.requestId,
      attempts: result.attempts,
    });
  }
}

// Transporte del gateway: sin token, la identidad del Sprite es la credencial.
export class GatewayTransport {
  readonly endpoint: Endpoint;
  private readonly options: ClientOptions;

  constructor(provider: string, connectionId: string, options: ClientOptions = {}) {
    this.endpoint = gatewayEndpoint(provider, connectionId);
    this.options = options;
  }

  request(route: string, options: CallOptions = {}): Promise<CallResult> {
    return executeRequest(this.endpoint, route, { ...this.options, ...options });
  }

  async json<T>(route: string, options: CallOptions = {}): Promise<T> {
    return jsonResult<T>(await this.request(route, options));
  }
}

// Transporte directo para desarrollo local: el token se inyecta por el
// llamador y nunca se registra ni se incluye en mensajes de error.
export class DirectTransport {
  readonly endpoint: Endpoint;
  private readonly options: ClientOptions;

  constructor(baseUrl: string, token: string, options: DirectTransportOptions = {}) {
    this.endpoint = directEndpoint(baseUrl, token, options);
    this.options = options;
  }

  request(route: string, options: CallOptions = {}): Promise<CallResult> {
    return executeRequest(this.endpoint, route, { ...this.options, ...options });
  }

  async json<T>(route: string, options: CallOptions = {}): Promise<T> {
    return jsonResult<T>(await this.request(route, options));
  }
}
