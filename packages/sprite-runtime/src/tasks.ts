// Tasks API del Sprite sobre /.sprite/api.sock. Referencia:
// https://docs.fly.io/sprites/keeping-sprites-running.md
// Un task es una "hold" que mantiene el Sprite activo. Heartbeat por defecto:
// refrescado cada 60 s con expiración de 5 min (cuatro latidos de margen).
// Un fallo HTTP nunca se convierte en false/null: se lanza un RuntimeError.

import { RuntimeError, isRuntimeError } from './errors.ts';
import { unixSocketTransport, type SocketTransport, type SocketMethod, DEFAULT_SOCKET_PATH } from './socket.ts';

export const DEFAULT_TASK_EXPIRE = '5m';
export const DEFAULT_HEARTBEAT_MS = 60_000;
export const MAX_EXPIRE_SECONDS = 3_600;
export const TASK_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export type Expire = number | string;

export function expireToSeconds(expire: Expire): number {
  let seconds: number;
  if (typeof expire === 'number') {
    seconds = expire;
  } else {
    const match = /^(\d+)([smh]?)$/.exec(expire.trim());
    if (match === null) throw new RuntimeError('invalid_argument', 'expire debe ser segundos o "30s"/"5m"/"1h"');
    const amount = Number(match[1] ?? '0');
    const unit = match[2] ?? '';
    seconds = unit === 'm' ? amount * 60 : unit === 'h' ? amount * 3_600 : amount;
  }
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_EXPIRE_SECONDS) {
    throw new RuntimeError('invalid_argument', `expire debe estar entre 1 y ${MAX_EXPIRE_SECONDS} segundos`);
  }
  return seconds;
}

export interface TaskInfo {
  readonly name: string;
  readonly startedAt: string;
  readonly expiresAt: string;
}

function isTaskPayload(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)['name'] === 'string' &&
    typeof (value as Record<string, unknown>)['started_at'] === 'string' &&
    typeof (value as Record<string, unknown>)['expires_at'] === 'string'
  );
}

function normalizeTask(value: unknown): TaskInfo {
  if (!isTaskPayload(value)) throw new RuntimeError('protocol', 'tarea con formato inesperado');
  return {
    name: value['name'] as string,
    startedAt: value['started_at'] as string,
    expiresAt: value['expires_at'] as string,
  };
}

export interface Scheduler {
  setInterval(callback: () => void, ms: number): { dispose(): void };
}

export const systemScheduler: Scheduler = {
  setInterval(callback: () => void, ms: number): { dispose(): void } {
    const handle = setInterval(callback, ms);
    return { dispose: () => clearInterval(handle) };
  },
};

export class TasksClient {
  readonly transport: SocketTransport;

  constructor(transport: SocketTransport = unixSocketTransport(DEFAULT_SOCKET_PATH)) {
    this.transport = transport;
  }

  private async request(method: SocketMethod, path: string, body?: unknown): Promise<{ status: number; payload: unknown }> {
    const response = await this.transport({ method, path, body });
    let payload: unknown = null;
    if (typeof response.body === 'string' && response.body.trim().length > 0) {
      try {
        payload = JSON.parse(response.body);
      } catch (cause) {
        throw new RuntimeError('protocol', 'respuesta de Tasks API no es JSON válido', { cause });
      }
    }
    if (response.status === 404) throw new RuntimeError('not_found', `recurso no encontrado: ${path}`, { status: 404 });
    if (response.status === 409) throw new RuntimeError('conflict', `conflicto al crear o actualizar: ${path}`, { status: 409 });
    if (response.status < 200 || response.status >= 300) {
      throw new RuntimeError('http_status', `Tasks API respondió ${response.status} en ${path}`, { status: response.status });
    }
    return { status: response.status, payload };
  }

  private static assertName(name: string): void {
    if (!TASK_NAME_PATTERN.test(name)) throw new RuntimeError('invalid_argument', 'nombre de task inválido');
  }

  private static taskPath(name: string): string {
    TasksClient.assertName(name);
    return `/v1/tasks/${encodeURIComponent(name)}`;
  }

  async list(): Promise<TaskInfo[]> {
    const { payload } = await this.request('GET', '/v1/tasks');
    if (typeof payload !== 'object' || payload === null || !Array.isArray((payload as Record<string, unknown>)['tasks'])) {
      throw new RuntimeError('protocol', 'respuesta de list sin array "tasks"');
    }
    return ((payload as Record<string, unknown>)['tasks'] as unknown[]).map(normalizeTask);
  }

  async get(name: string): Promise<TaskInfo> {
    const { payload } = await this.request('GET', TasksClient.taskPath(name));
    return normalizeTask(payload);
  }

  async create(name: string, expire: Expire): Promise<TaskInfo> {
    const seconds = expireToSeconds(expire);
    TasksClient.assertName(name);
    const { payload } = await this.request('POST', '/v1/tasks', { name, expire: seconds });
    return isTaskPayload(payload) ? normalizeTask(payload) : this.get(name);
  }

  // PUT crea o refresca: es la operación que usa el heartbeat.
  async upsert(name: string, expire: Expire): Promise<TaskInfo> {
    const seconds = expireToSeconds(expire);
    const { payload } = await this.request('PUT', TasksClient.taskPath(name), { expire: seconds });
    return isTaskPayload(payload) ? normalizeTask(payload) : this.get(name);
  }

  async refresh(name: string, expire: Expire): Promise<TaskInfo> {
    return this.upsert(name, expire);
  }

  async remove(name: string): Promise<void> {
    await this.request('DELETE', TasksClient.taskPath(name));
  }
}

export interface HeartbeatOptions {
  readonly intervalMs?: number;
  readonly expire?: Expire;
  readonly scheduler?: Scheduler;
  readonly onError?: (error: unknown) => void;
}

export class Heartbeat {
  readonly client: TasksClient;
  readonly name: string;
  readonly intervalMs: number;
  readonly expire: Expire;
  readonly scheduler: Scheduler;
  readonly onError: ((error: unknown) => void) | undefined;
  private handle: { dispose(): void } | null = null;
  private failure: unknown = null;

  constructor(client: TasksClient, name: string, options: HeartbeatOptions = {}) {
    this.client = client;
    this.name = name;
    this.intervalMs = options.intervalMs ?? DEFAULT_HEARTBEAT_MS;
    this.expire = options.expire ?? DEFAULT_TASK_EXPIRE;
    this.scheduler = options.scheduler ?? systemScheduler;
    this.onError = options.onError;
    if (!Number.isFinite(this.intervalMs) || this.intervalMs <= 0) {
      throw new RuntimeError('invalid_argument', 'intervalMs debe ser > 0');
    }
    expireToSeconds(this.expire);
  }

  get lastError(): unknown {
    return this.failure;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  async start(): Promise<void> {
    if (this.handle !== null) throw new RuntimeError('closed', 'el heartbeat ya está activo');
    await this.client.upsert(this.name, this.expire);
    const handle = this.scheduler.setInterval(() => {
      void this.tick().catch((error: unknown) => {
        this.failure = error;
        if (this.onError !== undefined) this.onError(error);
      });
    }, this.intervalMs);
    this.handle = handle;
  }

  async tick(): Promise<void> {
    await this.client.refresh(this.name, this.expire);
  }

  stop(): void {
    if (this.handle === null) return;
    this.handle.dispose();
    this.handle = null;
  }
}

export interface TaskHoldOptions extends HeartbeatOptions {
  readonly client: TasksClient;
  readonly name: string;
}

export class TaskHold {
  readonly client: TasksClient;
  readonly name: string;
  readonly options: HeartbeatOptions;

  constructor(options: TaskHoldOptions) {
    this.client = options.client;
    this.name = options.name;
    this.options = {
      intervalMs: options.intervalMs,
      expire: options.expire,
      scheduler: options.scheduler,
      onError: options.onError,
    };
  }

  async acquire(): Promise<TaskInfo> {
    return this.client.create(this.name, this.options.expire ?? DEFAULT_TASK_EXPIRE);
  }

  // DELETE idempotente: si la tarea ya venció, 404 no es un error de liberación.
  async release(): Promise<void> {
    try {
      await this.client.remove(this.name);
    } catch (error) {
      if (!isRuntimeError(error, 'not_found')) throw error;
    }
  }

  // Mantiene la hold durante todo el trabajo. Si un latido falló, el error se
  // propaga: no se reporta éxito con el Sprite sin protección.
  async run<T>(job: () => T | Promise<T>): Promise<T> {
    const heartbeat = new Heartbeat(this.client, this.name, this.options);
    try {
      await heartbeat.start();
      const result = await job();
      if (heartbeat.lastError !== null) throw heartbeat.lastError;
      return result;
    } finally {
      heartbeat.stop();
      await this.release();
    }
  }
}
