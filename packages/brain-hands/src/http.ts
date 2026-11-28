// Control plane HTTP del puerto MachineProvider. No habla con la API de Fly:
// es un protocolo local pequeño y auditable, con el que se prueban los dos
// adapters (cliente real por fetch + servidor falso con node:http).
// La semántica de casa/manos se apoya en la documentación oficial:
//   https://docs.fly.io/sprites/ (VM aislada para código no confiable)
//   https://docs.fly.io/sprites/cli/commands.md (create / destroy / file push)
// Ningún mensaje de error del servidor remoto se propaga al llamador: solo
// códigos y estados, para no filtrar secretos que un servidor ajeno incluya.

import { BRAIN_HANDS_ERROR_CODES, BrainHandsError, isBrainHandsError, type BrainHandsErrorCode } from './errors.ts';
import type {
  ExecRequest,
  ExecResult,
  FileEntry,
  Machine,
  MachineCreateSpec,
  MachineFilter,
  MachineProvider,
} from './port.ts';

export interface HttpRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

export type HttpRequester = (request: HttpRequest) => Promise<HttpResponse>;

export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

export function fetchRequester(baseUrl: string, fetchImpl: typeof fetch = fetch): HttpRequester {
  const root = baseUrl.replace(/\/+$/, '');
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const response = await fetchImpl(`${root}${request.path}`, {
      method: request.method,
      headers: request.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: request.body,
      signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
    });
    return { status: response.status, body: await response.text() };
  };
}

function statusForCode(code: BrainHandsErrorCode): number {
  if (code === 'invalid_argument' || code === 'code_rejected') return 400;
  if (code === 'not_found') return 404;
  if (code === 'conflict') return 409;
  if (code === 'expired') return 410;
  if (code === 'timeout') return 408;
  if (code === 'closed') return 503;
  if (code === 'protocol' || code === 'http_status') return 502;
  return 500;
}

function codeForStatus(status: number): BrainHandsErrorCode {
  if (status === 400 || status === 422) return 'invalid_argument';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 410) return 'expired';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 503) return 'closed';
  if (status >= 500) return 'provider_failed';
  return 'http_status';
}

function errorEnvelope(error: unknown): HttpResponse {
  const known = isBrainHandsError(error);
  const code: BrainHandsErrorCode = known ? error.code : 'provider_failed';
  const message = known ? error.message : 'fallo interno del control plane';
  return {
    status: statusForCode(code),
    body: JSON.stringify({ error: { code, message } }),
  };
}

function throwRemoteError(response: HttpResponse): never {
  let code: BrainHandsErrorCode = codeForStatus(response.status);
  try {
    const parsed: unknown = JSON.parse(response.body);
    if (typeof parsed === 'object' && parsed !== null) {
      const error = (parsed as Record<string, unknown>)['error'];
      if (typeof error === 'object' && error !== null) {
        const candidate = (error as Record<string, unknown>)['code'];
        if (typeof candidate === 'string' && BRAIN_HANDS_ERROR_CODES.includes(candidate as BrainHandsErrorCode)) {
          code = candidate as BrainHandsErrorCode;
        }
      }
    }
  } catch {
    // Cuerpo no JSON: se conserva el código derivado del estado HTTP.
  }
  // No se usa el mensaje remoto: puede contener secretos del servidor.
  throw new BrainHandsError(code, `respuesta HTTP ${response.status} (${code})`, {
    status: response.status,
    details: { status: response.status },
  });
}

async function send(requester: HttpRequester, method: string, path: string, body?: unknown): Promise<unknown> {
  let response: HttpResponse;
  try {
    response = await requester({
      method,
      path,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new BrainHandsError('provider_failed', 'no se pudo contactar al control plane', { cause: error });
  }
  if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
    throw new BrainHandsError('protocol', 'respuesta HTTP con estado no válido');
  }
  if (response.status < 200 || response.status >= 300) throwRemoteError(response);
  if (response.body.length === 0) return undefined;
  try {
    return JSON.parse(response.body);
  } catch {
    throw new BrainHandsError('protocol', 'respuesta HTTP con cuerpo no JSON');
  }
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BrainHandsError('protocol', `${label} no es un objeto`);
  }
  return value as Record<string, unknown>;
}

function parseMachine(value: unknown): Machine {
  const record = requireObject(value, 'máquina');
  const role = record['role'];
  const state = record['state'];
  const expires = record['expiresAtMs'];
  if (typeof record['id'] !== 'string' || typeof record['name'] !== 'string' ||
      (role !== 'home' && role !== 'hands') || (state !== 'running' && state !== 'destroyed') ||
      !Number.isInteger(record['createdAtMs']) ||
      (expires !== null && (!Number.isInteger(expires) || typeof expires !== 'number'))) {
    throw new BrainHandsError('protocol', 'máquina con formato desconocido');
  }
  return {
    id: record['id'],
    name: record['name'],
    role,
    state,
    createdAtMs: record['createdAtMs'] as number,
    expiresAtMs: expires as number | null,
  };
}

function parseMachineList(value: unknown): readonly Machine[] {
  const record = requireObject(value, 'lista de máquinas');
  const machines = record['machines'];
  if (!Array.isArray(machines)) throw new BrainHandsError('protocol', 'lista de máquinas no válida');
  // [] es válido solo si el servidor respondió explícitamente esa lista.
  return machines.map(parseMachine);
}

function parseExecResult(value: unknown): ExecResult {
  const record = requireObject(value, 'resultado de exec');
  if (!Number.isInteger(record['exitCode']) || typeof record['stdout'] !== 'string' ||
      typeof record['stderr'] !== 'string' || !Number.isInteger(record['durationMs'])) {
    throw new BrainHandsError('protocol', 'resultado de exec con formato desconocido');
  }
  return {
    exitCode: record['exitCode'] as number,
    stdout: record['stdout'],
    stderr: record['stderr'],
    durationMs: record['durationMs'] as number,
  };
}

function parseStringList(value: unknown): readonly string[] {
  const record = requireObject(value, 'lista de ids');
  const ids = record['ids'];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
    throw new BrainHandsError('protocol', 'lista de ids no válida');
  }
  return ids as string[];
}

export class HttpMachineProvider implements MachineProvider {
  private readonly requester: HttpRequester;

  constructor(requester: HttpRequester) {
    if (typeof requester !== 'function') {
      throw new BrainHandsError('invalid_argument', 'requester no válido');
    }
    this.requester = requester;
  }

  async create(spec: MachineCreateSpec): Promise<Machine> {
    return parseMachine(await send(this.requester, 'POST', '/v1/machines', spec));
  }

  async get(id: string): Promise<Machine> {
    return parseMachine(await send(this.requester, 'GET', `/v1/machines/${encodeURIComponent(id)}`));
  }

  async list(filter: MachineFilter = {}): Promise<readonly Machine[]> {
    const params = new URLSearchParams();
    if (filter.role !== undefined) params.set('role', filter.role);
    if (filter.name !== undefined) params.set('name', filter.name);
    const query = params.size > 0 ? `?${params.toString()}` : '';
    return parseMachineList(await send(this.requester, 'GET', `/v1/machines${query}`));
  }

  async exec(id: string, request: ExecRequest): Promise<ExecResult> {
    return parseExecResult(await send(this.requester, 'POST', `/v1/machines/${encodeURIComponent(id)}/exec`, request));
  }

  async writeFiles(id: string, files: readonly FileEntry[]): Promise<void> {
    await send(this.requester, 'PUT', `/v1/machines/${encodeURIComponent(id)}/files`, { files });
  }

  async readFile(id: string, path: string): Promise<string> {
    const query = new URLSearchParams({ path });
    const value = await send(this.requester, 'GET', `/v1/machines/${encodeURIComponent(id)}/files?${query.toString()}`);
    const record = requireObject(value, 'archivo');
    if (typeof record['content'] !== 'string') throw new BrainHandsError('protocol', 'archivo con formato desconocido');
    return record['content'];
  }

  async destroy(id: string): Promise<void> {
    await send(this.requester, 'DELETE', `/v1/machines/${encodeURIComponent(id)}`);
  }

  async reapExpired(nowMs?: number): Promise<readonly string[]> {
    return parseStringList(await send(this.requester, 'POST', '/v1/reap', nowMs === undefined ? {} : { nowMs }));
  }
}

function bodyObject(request: HttpRequest): Record<string, unknown> {
  if (request.body === undefined || request.body.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(request.body);
  } catch {
    throw new BrainHandsError('invalid_argument', 'cuerpo JSON no válido');
  }
  return requireObject(parsed, 'cuerpo');
}

function ok(value: unknown): HttpResponse {
  return { status: 200, body: JSON.stringify(value) };
}

function created(value: unknown): HttpResponse {
  return { status: 201, body: JSON.stringify(value) };
}

function noContent(): HttpResponse {
  return { status: 204, body: '' };
}

// Manejador del control plane: convierte HTTP en llamadas al puerto y traduce
// errores a un sobre JSON con `code`. Se usa con el servidor falso de tests.
export function createControlPlaneHandler(provider: MachineProvider): HttpRequester {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    try {
      const url = new URL(request.path, 'http://control-plane.local');
      const parts = url.pathname.split('/').filter((part) => part.length > 0).map((part) => decodeURIComponent(part));
      const method = request.method.toUpperCase();
      if (parts[0] !== 'v1') throw new BrainHandsError('not_found', 'ruta desconocida');

      if (parts[1] === 'machines' && parts.length === 2) {
        if (method === 'POST') return created(await provider.create(bodyObject(request) as unknown as MachineCreateSpec));
        if (method === 'GET') {
          const role = url.searchParams.get('role');
          const name = url.searchParams.get('name');
          if (role !== null && role !== 'home' && role !== 'hands') {
            throw new BrainHandsError('invalid_argument', 'rol de máquina no válido');
          }
          const filter: MachineFilter = {
            ...(role === null ? {} : { role }),
            ...(name === null ? {} : { name }),
          };
          return ok({ machines: await provider.list(filter) });
        }
      }

      if (parts[1] === 'machines' && parts.length === 3) {
        const id = parts[2] as string;
        if (method === 'GET') return ok(await provider.get(id));
        if (method === 'DELETE') {
          await provider.destroy(id);
          return noContent();
        }
      }

      if (parts[1] === 'machines' && parts[3] === 'exec' && parts.length === 4 && method === 'POST') {
        return ok(await provider.exec(parts[2] as string, bodyObject(request) as unknown as ExecRequest));
      }

      if (parts[1] === 'machines' && parts[3] === 'files' && parts.length === 4) {
        const id = parts[2] as string;
        if (method === 'PUT') {
          const files = bodyObject(request)['files'];
          if (!Array.isArray(files)) throw new BrainHandsError('invalid_argument', 'files debe ser una lista');
          await provider.writeFiles(id, files as FileEntry[]);
          return noContent();
        }
        if (method === 'GET') {
          const path = url.searchParams.get('path');
          if (path === null) throw new BrainHandsError('invalid_argument', 'falta path');
          return ok({ content: await provider.readFile(id, path) });
        }
      }

      if (parts[1] === 'reap' && parts.length === 2 && method === 'POST') {
        const nowMs = bodyObject(request)['nowMs'];
        return ok({ ids: await provider.reapExpired(typeof nowMs === 'number' ? nowMs : undefined) });
      }

      throw new BrainHandsError('not_found', 'ruta desconocida');
    } catch (error) {
      return errorEnvelope(error);
    }
  };
}
