// Adapter HTTP de referencia sobre node:http (middleware + endpoint de decisión).
//
// Documentación oficial consultada:
// - Sprites Connectors (deny-by-default, name prefix, labels, allowed/blocked
//   endpoints, errores 403 y gateway sin header Authorization):
//   https://docs.fly.io/sprites/concepts/connectors.md
// - RFC 9110 §15.5.4, 403 Forbidden: https://www.rfc-editor.org/rfc/rfc9110#name-403-forbidden
// - MDN, 403 Forbidden: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/403
//
// Este adapter NO lee ni registra credenciales: en el gateway de Sprites el
// token se adjunta fuera del Sprite. Un fallo interno se responde como 500,
// nunca como 403: "no se pudo decidir" no es "no autorizado".

import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { fail, isRoutePolicyError, RoutePolicyError } from './errors.ts';
import type { Decision, RouteDecisionApi } from './types.ts';

const BASE_URL = 'http://route-policy.local';
const REQUEST_FIELDS = ['connector', 'connectionId', 'spriteName', 'labels', 'method', 'path', 'attributes'] as const;

export interface HttpRoutePolicyOptions {
  // Límite del cuerpo JSON del endpoint de decisión (64 KiB por omisión).
  readonly maxBodyBytes?: number;
  readonly connectorHeader?: string;
  readonly connectionHeader?: string;
  readonly spriteHeader?: string;
  readonly labelsHeader?: string;
}

interface ResolvedHttpOptions {
  readonly maxBodyBytes: number;
  readonly connectorHeader: string;
  readonly connectionHeader: string;
  readonly spriteHeader: string;
  readonly labelsHeader: string;
}

export type DecisionHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
export type RoutePolicyMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next?: () => void | Promise<void>,
) => Promise<void>;

function resolveOptions(options: HttpRoutePolicyOptions): ResolvedHttpOptions {
  return {
    maxBodyBytes: options.maxBodyBytes ?? 64 * 1024,
    connectorHeader: options.connectorHeader ?? 'x-connector',
    connectionHeader: options.connectionHeader ?? 'x-connection-id',
    spriteHeader: options.spriteHeader ?? 'x-sprite-name',
    labelsHeader: options.labelsHeader ?? 'x-sprite-labels',
  };
}

function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function splitLabels(value: string): string[] {
  return value.split(',').map((label) => label.trim()).filter((label) => label.length > 0);
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes: Uint8Array = chunk instanceof Uint8Array
      ? chunk
      : new TextEncoder().encode(String(chunk));
    total += bytes.byteLength;
    if (total > maxBytes) {
      fail('invalid_http_request', '$.body', `el cuerpo supera ${maxBytes} bytes`);
    }
    chunks.push(bytes);
  }
  if (total === 0) return undefined;
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(joined)) as unknown;
  } catch (error) {
    throw new RoutePolicyError('invalid_http_request', '$.body', 'JSON inválido', { cause: error });
  }
}

// Compone la petición de dominio desde query string, cabeceras y (opcionalmente)
// un cuerpo JSON. El cuerpo manda; después la query; después las cabeceras.
async function readRouteInput(
  req: IncomingMessage,
  resolved: ResolvedHttpOptions,
  withBody: boolean,
): Promise<unknown> {
  const url = new URL(req.url ?? '/', BASE_URL);
  const input: Record<string, unknown> = Object.create(null) as Record<string, unknown>;

  const fromHeader = (key: string, name: string): void => {
    const value = headerValue(req.headers, name);
    if (value !== undefined && value !== '') input[key] = value;
  };
  const fromQuery = (key: string): void => {
    const value = url.searchParams.get(key);
    if (value !== null && value !== '') input[key] = value;
  };

  fromHeader('connector', resolved.connectorHeader);
  fromHeader('connectionId', resolved.connectionHeader);
  fromHeader('spriteName', resolved.spriteHeader);
  const headerLabels = headerValue(req.headers, resolved.labelsHeader);
  if (headerLabels !== undefined && headerLabels !== '') input.labels = splitLabels(headerLabels);

  fromQuery('connector');
  fromQuery('connectionId');
  fromQuery('spriteName');
  const queryLabels = url.searchParams.getAll('labels');
  if (queryLabels.length > 0) {
    input.labels = queryLabels.flatMap((value) => splitLabels(value));
  }
  input.path = url.pathname;
  fromQuery('path');
  if (req.method !== undefined) input.method = req.method;
  fromQuery('method');

  if (withBody) {
    const body = await readJsonBody(req, resolved.maxBodyBytes);
    if (body !== undefined) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        fail('invalid_http_request', '$.body', 'se esperaba un objeto JSON');
      }
      const record = body as Record<string, unknown>;
      for (const field of REQUEST_FIELDS) {
        if (Object.hasOwn(record, field)) input[field] = record[field];
      }
    }
  }
  return input;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  if (!res.headersSent) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  res.end(JSON.stringify(payload));
}

// 403 solo para decisiones de la política. Los errores NO pasan por aquí.
export function writeDecision(res: ServerResponse, decision: Decision): void {
  if (res.writableEnded || res.headersSent) return;
  res.setHeader('X-Route-Policy-Reason', decision.reasonCode);
  if (decision.outcome === 'deny') {
    sendJson(res, 403, {
      error: 'forbidden',
      code: decision.reasonCode,
      policyId: decision.policyId,
      ruleId: decision.ruleId,
      reason: decision.reason,
    });
    return;
  }
  sendJson(res, 200, {
    allowed: true,
    outcome: decision.outcome,
    policyId: decision.policyId,
    ruleId: decision.ruleId,
    reasonCode: decision.reasonCode,
    reason: decision.reason,
  });
}

export function writeHttpError(res: ServerResponse, error: unknown): void {
  if (isRoutePolicyError(error) && (error.code === 'invalid_request' || error.code === 'invalid_http_request')) {
    sendJson(res, 400, { error: 'invalid_request', code: error.code, message: error.message, path: error.path });
    return;
  }
  if (isRoutePolicyError(error, 'not_found')) {
    sendJson(res, 404, { error: 'not_found', code: error.code, message: error.message });
    return;
  }
  // Un error de API nunca es un "no": se distingue del 403 con un 500 opaco.
  sendJson(res, 500, {
    error: 'internal',
    code: 'decision_failed',
    message: 'No se pudo evaluar la política de rutas',
  });
}

// Endpoint de decisión: siempre responde JSON (200/400/403/500).
export function createDecisionHandler(api: RouteDecisionApi, options: HttpRoutePolicyOptions = {}): DecisionHandler {
  const resolved = resolveOptions(options);
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const input = await readRouteInput(req, resolved, true);
      const decision = await api.decide(input);
      writeDecision(res, decision);
    } catch (error) {
      writeHttpError(res, error);
    }
  };
}

// Middleware para node:http: en deny responde 403 y NO llama a next; en allow
// llama a next. Sin `next`, se comporta como endpoint de decisión (útil en tests).
export function createRoutePolicyMiddleware(
  api: RouteDecisionApi,
  options: HttpRoutePolicyOptions = {},
): RoutePolicyMiddleware {
  const resolved = resolveOptions(options);
  return async (req: IncomingMessage, res: ServerResponse, next?: () => void | Promise<void>): Promise<void> => {
    let decision: Decision;
    try {
      const input = await readRouteInput(req, resolved, false);
      decision = await api.decide(input);
    } catch (error) {
      writeHttpError(res, error);
      return;
    }
    if (decision.outcome === 'deny') {
      writeDecision(res, decision);
      return;
    }
    if (next !== undefined) {
      await next();
      return;
    }
    writeDecision(res, decision);
  };
}
