// Registro de services dentro del Sprite con `sprite-env`. Referencia:
// https://docs.fly.io/sprites/concepts/services.md
// `sprite-env services create <name> --cmd <bin> --args <a,b,c> --http-port 8080`
// define un proceso que el runtime inicia en boot, reinicia si crashea y que el
// proxy despierta cuando llega una petición. Solo un service puede tener HTTP port.

import type { ExecRequest, Executor } from './transport.ts';
import { RuntimeError } from './errors.ts';

export const DEFAULT_HTTP_PORT = 8080;
export const SERVICE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SIGNAL_PATTERN = /^[A-Z][A-Z0-9]*$/;

export interface ServiceDefinition {
  readonly name: string;
  readonly cmd: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly dir?: string;
  readonly needs?: readonly string[];
  readonly httpPort?: number;
}

export function validateServiceDefinition(def: ServiceDefinition): void {
  if (!SERVICE_NAME_PATTERN.test(def.name)) {
    throw new RuntimeError('invalid_argument', 'nombre de service inválido');
  }
  if (def.cmd.length === 0 || /[\s,]/.test(def.cmd)) {
    throw new RuntimeError('invalid_argument', '--cmd lleva solo el binario, sin argumentos ni comas');
  }
  for (const arg of def.args ?? []) {
    if (arg.includes(',')) throw new RuntimeError('invalid_argument', 'los argumentos no pueden contener comas');
  }
  for (const [key, value] of Object.entries(def.env ?? {})) {
    if (!ENV_KEY_PATTERN.test(key) || value.includes(',')) {
      throw new RuntimeError('invalid_argument', 'variable de entorno inválida para --env');
    }
  }
  for (const need of def.needs ?? []) {
    if (!SERVICE_NAME_PATTERN.test(need)) throw new RuntimeError('invalid_argument', 'dependencia inválida en --needs');
  }
  if (def.httpPort !== undefined && (!Number.isInteger(def.httpPort) || def.httpPort < 1 || def.httpPort > 65535)) {
    throw new RuntimeError('invalid_argument', 'httpPort debe ser un puerto entero');
  }
}

export function serviceCreateArgs(def: ServiceDefinition): string[] {
  validateServiceDefinition(def);
  const args = ['sprite-env', 'services', 'create', def.name, '--cmd', def.cmd];
  if (def.args !== undefined && def.args.length > 0) args.push('--args', def.args.join(','));
  if (def.env !== undefined && Object.keys(def.env).length > 0) {
    args.push('--env', Object.entries(def.env).map(([key, value]) => `${key}=${value}`).join(','));
  }
  if (def.dir !== undefined) {
    if (def.dir.length === 0 || def.dir.includes(',')) throw new RuntimeError('invalid_argument', '--dir inválido');
    args.push('--dir', def.dir);
  }
  if (def.needs !== undefined && def.needs.length > 0) args.push('--needs', def.needs.join(','));
  if (def.httpPort !== undefined) args.push('--http-port', String(def.httpPort));
  return args;
}

export function serviceCreateRequest(def: ServiceDefinition): ExecRequest {
  return { argv: serviceCreateArgs(def) };
}

export type ServiceEvent =
  | { readonly type: 'started'; readonly timestamp: number }
  | { readonly type: 'complete'; readonly logFiles: Readonly<Record<string, string>>; readonly timestamp: number }
  | { readonly type: 'exit'; readonly exitCode: number; readonly timestamp: number }
  | { readonly type: 'unknown'; readonly raw: string };

export function parseServiceStream(stdout: string): ServiceEvent[] {
  const events: ServiceEvent[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (cause) {
      throw new RuntimeError('protocol', 'stream de service no es NDJSON válido', { cause });
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new RuntimeError('protocol', 'evento de service inválido');
    }
    const record = parsed as Record<string, unknown>;
    const timestamp = typeof record['timestamp'] === 'number' ? record['timestamp'] : 0;
    if (record['type'] === 'started') {
      events.push({ type: 'started', timestamp });
    } else if (record['type'] === 'exit') {
      if (typeof record['exit_code'] !== 'number') throw new RuntimeError('protocol', 'evento exit sin exit_code');
      events.push({ type: 'exit', exitCode: record['exit_code'], timestamp });
    } else if (record['type'] === 'complete') {
      const files: Record<string, string> = {};
      const rawFiles = record['log_files'];
      if (typeof rawFiles === 'object' && rawFiles !== null) {
        for (const [key, value] of Object.entries(rawFiles)) {
          if (typeof value === 'string') files[key] = value;
        }
      }
      events.push({ type: 'complete', logFiles: files, timestamp });
    } else {
      events.push({ type: 'unknown', raw: trimmed });
    }
  }
  return events;
}

export function assertServiceStarted(events: readonly ServiceEvent[]): void {
  const exit = events.find((event): event is Extract<ServiceEvent, { type: 'exit' }> => event.type === 'exit');
  if (exit !== undefined && exit.exitCode !== 0) {
    throw new RuntimeError('service_failed', 'el service terminó durante el arranque', {
      details: { exitCode: exit.exitCode },
    });
  }
  if (!events.some((event) => event.type === 'started')) {
    throw new RuntimeError('protocol', 'el stream no informó el arranque del service');
  }
}

export interface ServiceState {
  readonly name: string;
  readonly status: string;
  readonly pid?: number;
  readonly startedAt?: string;
  readonly restartCount?: number;
}

export interface ServiceInfo {
  readonly name: string;
  readonly cmd: string;
  readonly args: readonly string[];
  readonly httpPort: number | null;
  readonly state?: ServiceState;
}

function normalizeServiceInfo(value: unknown): ServiceInfo {
  if (typeof value !== 'object' || value === null) throw new RuntimeError('protocol', 'service inválido');
  const record = value as Record<string, unknown>;
  if (typeof record['name'] !== 'string' || typeof record['cmd'] !== 'string') {
    throw new RuntimeError('protocol', 'service sin name o cmd');
  }
  const args = record['args'];
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new RuntimeError('protocol', 'service con args inválidos');
  }
  const rawPort = record['http_port'];
  if (rawPort !== null && rawPort !== undefined && typeof rawPort !== 'number') {
    throw new RuntimeError('protocol', 'service con http_port inválido');
  }
  const rawState = record['state'];
  let state: ServiceState | undefined;
  if (typeof rawState === 'object' && rawState !== null) {
    const s = rawState as Record<string, unknown>;
    if (typeof s['name'] !== 'string' || typeof s['status'] !== 'string') {
      throw new RuntimeError('protocol', 'estado de service inválido');
    }
    state = {
      name: s['name'],
      status: s['status'],
      pid: typeof s['pid'] === 'number' ? s['pid'] : undefined,
      startedAt: typeof s['started_at'] === 'string' ? s['started_at'] : undefined,
      restartCount: typeof s['restart_count'] === 'number' ? s['restart_count'] : undefined,
    };
  }
  return {
    name: record['name'],
    cmd: record['cmd'],
    args: args as string[],
    httpPort: typeof rawPort === 'number' ? rawPort : null,
    state,
  };
}

function parseJsonServices(stdout: string): ServiceInfo[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (cause) {
    throw new RuntimeError('protocol', 'formato de "services list" no verificado: se esperaba JSON', { cause });
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>)['services'])
      ? ((parsed as Record<string, unknown>)['services'] as unknown[])
      : null;
  if (rows === null) throw new RuntimeError('protocol', 'formato de "services list" desconocido');
  return rows.map(normalizeServiceInfo);
}

export interface SpriteServicesOptions {
  readonly parseList?: (stdout: string) => ServiceInfo[];
}

export class SpriteServices {
  readonly executor: Executor;
  readonly parseList: (stdout: string) => ServiceInfo[];

  constructor(executor: Executor, options: SpriteServicesOptions = {}) {
    this.executor = executor;
    this.parseList = options.parseList ?? parseJsonServices;
  }

  private async run(argv: readonly string[]): Promise<string> {
    const result = await this.executor({ argv });
    if (result.exitCode !== 0) {
      throw new RuntimeError('executor_failed', `sprite-env terminó con código ${result.exitCode}`, {
        details: { exitCode: result.exitCode },
      });
    }
    return result.stdout;
  }

  private static assertName(name: string): void {
    if (!SERVICE_NAME_PATTERN.test(name)) throw new RuntimeError('invalid_argument', 'nombre de service inválido');
  }

  async create(def: ServiceDefinition): Promise<ServiceEvent[]> {
    const result = await this.executor(serviceCreateRequest(def));
    if (result.exitCode !== 0) {
      throw new RuntimeError('service_failed', `no se pudo registrar el service "${def.name}"`, {
        details: { exitCode: result.exitCode },
      });
    }
    return parseServiceStream(result.stdout);
  }

  // Registra el service HTTP del Sprite en el puerto 8080 (el que enruta la URL).
  async registerHttpService(def: Omit<ServiceDefinition, 'httpPort'>, port = DEFAULT_HTTP_PORT): Promise<ServiceEvent[]> {
    return this.create({ ...def, httpPort: port });
  }

  async get(name: string): Promise<ServiceInfo> {
    SpriteServices.assertName(name);
    const stdout = await this.run(['sprite-env', 'services', 'get', name]);
    return normalizeServiceInfo(parseJsonOrThrow(stdout));
  }

  async list(): Promise<ServiceInfo[]> {
    const stdout = await this.run(['sprite-env', 'services', 'list']);
    return this.parseList(stdout);
  }

  async start(name: string): Promise<ServiceEvent[]> {
    SpriteServices.assertName(name);
    return parseServiceStream(await this.run(['sprite-env', 'services', 'start', name]));
  }

  async stop(name: string): Promise<void> {
    SpriteServices.assertName(name);
    await this.run(['sprite-env', 'services', 'stop', name]);
  }

  async restart(name: string): Promise<ServiceEvent[]> {
    SpriteServices.assertName(name);
    return parseServiceStream(await this.run(['sprite-env', 'services', 'restart', name]));
  }

  async delete(name: string): Promise<void> {
    SpriteServices.assertName(name);
    await this.run(['sprite-env', 'services', 'delete', name]);
  }

  async signal(name: string, signalName: string): Promise<void> {
    SpriteServices.assertName(name);
    if (!SIGNAL_PATTERN.test(signalName)) throw new RuntimeError('invalid_argument', 'señal inválida');
    await this.run(['sprite-env', 'services', 'signal', name, signalName]);
  }
}

function parseJsonOrThrow(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch (cause) {
    throw new RuntimeError('protocol', '"services get" no devolvió JSON', { cause });
  }
}
