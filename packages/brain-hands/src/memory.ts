// Adapter en memoria del puerto MachineProvider. Es un control plane
// determinista (no lanza procesos): sirve para tests, desarrollo y para
// ejecutar la misma suite de contrato que el adapter HTTP. El reloj y el
// generador de ids se inyectan; el handler de exec decide el resultado.

import { randomUUID } from 'node:crypto';
import { systemClock, type Clock } from './clock.ts';
import { BrainHandsError, asBrainHandsError } from './errors.ts';
import { validateFilePath } from './paths.ts';
import { MAX_EXEC_TIMEOUT_MS, MAX_TTL_MS, MIN_TTL_MS, type ExecRequest, type ExecResult, type FileEntry, type Machine, type MachineCreateSpec, type MachineFilter, type MachineProvider } from './port.ts';

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export { MAX_EXEC_TIMEOUT_MS, MAX_TTL_MS, MIN_TTL_MS };
export const MAX_FILE_BYTES = 64 * 1024;
export const MAX_ENV_COUNT = 64;
export const MAX_ENV_BYTES = 8 * 1024;

export type ExecHandlerResult = Omit<ExecResult, 'durationMs'>;
export type ExecHandler = (id: string, request: ExecRequest) => ExecHandlerResult | Promise<ExecHandlerResult>;

export interface MemoryMachineProviderOptions {
  readonly clock?: Clock;
  readonly idFactory?: () => string;
  readonly execHandler?: ExecHandler;
}

export interface MemoryMachineStats {
  readonly execCount: number;
  readonly files: readonly string[];
  readonly destroyedReason: 'explicit' | 'ttl' | null;
  readonly destroyedAtMs: number | null;
}

interface MachineRecord {
  machine: Machine;
  files: Map<string, string>;
  execCount: number;
  destroyedReason: 'explicit' | 'ttl' | null;
  destroyedAtMs: number | null;
}

function cloneMachine(machine: Machine): Machine {
  return { ...machine };
}

function validateName(value: unknown): string {
  if (typeof value !== 'string' || !NAME_PATTERN.test(value)) {
    throw new BrainHandsError('invalid_argument', 'nombre de máquina no válido');
  }
  return value;
}

function validateTtl(spec: MachineCreateSpec): number | null {
  const ttl = spec.ttlMs;
  if (spec.role === 'home') {
    if (ttl !== undefined) {
      throw new BrainHandsError('invalid_argument', 'la casa no tiene TTL');
    }
    return null;
  }
  if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < MIN_TTL_MS || ttl > MAX_TTL_MS) {
    throw new BrainHandsError('invalid_argument', 'TTL de manos fuera de rango', {
      details: { minMs: MIN_TTL_MS, maxMs: MAX_TTL_MS },
    });
  }
  return ttl;
}

export function validateExecRequest(request: ExecRequest): ExecRequest {
  if (typeof request !== 'object' || request === null) {
    throw new BrainHandsError('invalid_argument', 'request de exec no válido');
  }
  if (!Array.isArray(request.argv) || request.argv.length === 0 ||
      request.argv.some((entry) => typeof entry !== 'string' || entry.length === 0 || entry.includes('\0'))) {
    throw new BrainHandsError('invalid_argument', 'argv debe ser una lista no vacía de texto');
  }
  const timeoutMs = request.timeoutMs ?? MAX_EXEC_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_EXEC_TIMEOUT_MS) {
    throw new BrainHandsError('invalid_argument', 'timeout de exec fuera de rango');
  }
  if (request.cwd !== undefined) validateFilePath(request.cwd);
  if (request.env !== undefined) {
    if (typeof request.env !== 'object' || request.env === null || Array.isArray(request.env)) {
      throw new BrainHandsError('invalid_argument', 'env debe ser un objeto');
    }
    const entries = Object.entries(request.env);
    if (entries.length > MAX_ENV_COUNT) {
      throw new BrainHandsError('invalid_argument', 'demasiadas variables de entorno');
    }
    let envBytes = 0;
    for (const [key, value] of entries) {
      if (!ENV_KEY_PATTERN.test(key) || typeof value !== 'string') {
        throw new BrainHandsError('invalid_argument', 'variable de entorno no válida');
      }
      envBytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
    }
    if (envBytes > MAX_ENV_BYTES) {
      throw new BrainHandsError('invalid_argument', 'env excede el tamaño máximo');
    }
  }
  return request;
}

const defaultExecHandler: ExecHandler = () => {
  throw new BrainHandsError('provider_failed', 'no hay execHandler configurado');
};

export class MemoryMachineProvider implements MachineProvider {
  private readonly records = new Map<string, MachineRecord>();
  private readonly clock: Clock;
  private readonly idFactory: () => string;
  private readonly execHandler: ExecHandler;

  constructor(options: MemoryMachineProviderOptions = {}) {
    this.clock = options.clock ?? systemClock;
    this.idFactory = options.idFactory ?? (() => randomUUID());
    this.execHandler = options.execHandler ?? defaultExecHandler;
  }

  private requireRecord(id: string): MachineRecord {
    if (typeof id !== 'string' || id.length === 0) {
      throw new BrainHandsError('invalid_argument', 'id de máquina no válido');
    }
    const record = this.records.get(id);
    if (record === undefined) throw new BrainHandsError('not_found', 'máquina no encontrada');
    return record;
  }

  private requireRunning(record: MachineRecord): void {
    if (record.machine.state !== 'running') {
      const code = record.destroyedReason === 'ttl' ? 'expired' : 'conflict';
      throw new BrainHandsError(code, 'la máquina ya no está disponible');
    }
  }

  // El reaper corre antes de cada operación: una mano vencida se destruye
  // aunque nadie llame explícitamente a reapExpired.
  private sweep(nowMs: number): readonly string[] {
    const reaped: string[] = [];
    for (const record of this.records.values()) {
      const expires = record.machine.expiresAtMs;
      if (record.machine.role === 'hands' && record.machine.state === 'running' &&
          expires !== null && expires <= nowMs) {
        record.machine = { ...record.machine, state: 'destroyed' };
        record.destroyedReason = 'ttl';
        record.destroyedAtMs = nowMs;
        reaped.push(record.machine.id);
      }
    }
    return reaped;
  }

  async create(spec: MachineCreateSpec): Promise<Machine> {
    if (typeof spec !== 'object' || spec === null) {
      throw new BrainHandsError('invalid_argument', 'spec de máquina no válida');
    }
    const name = validateName(spec.name);
    if (spec.role !== 'home' && spec.role !== 'hands') {
      throw new BrainHandsError('invalid_argument', 'rol de máquina no válido');
    }
    const ttl = validateTtl(spec);
    this.sweep(this.clock.nowMs());
    for (const record of this.records.values()) {
      if (record.machine.name === name && record.machine.state === 'running') {
        throw new BrainHandsError('conflict', 'ya existe una máquina con ese nombre');
      }
    }
    const id = this.idFactory();
    if (this.records.has(id)) throw new BrainHandsError('conflict', 'id de máquina repetido');
    const machine: Machine = {
      id,
      name,
      role: spec.role,
      state: 'running',
      createdAtMs: this.clock.nowMs(),
      expiresAtMs: ttl === null ? null : this.clock.nowMs() + ttl,
    };
    this.records.set(id, {
      machine,
      files: new Map(),
      execCount: 0,
      destroyedReason: null,
      destroyedAtMs: null,
    });
    return cloneMachine(machine);
  }

  async get(id: string): Promise<Machine> {
    this.sweep(this.clock.nowMs());
    return cloneMachine(this.requireRecord(id).machine);
  }

  async list(filter: MachineFilter = {}): Promise<readonly Machine[]> {
    this.sweep(this.clock.nowMs());
    const machines = [...this.records.values()]
      .map((record) => record.machine)
      .filter((machine) => filter.role === undefined || machine.role === filter.role)
      .filter((machine) => filter.name === undefined || machine.name === filter.name)
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
    return machines.map(cloneMachine);
  }

  async exec(id: string, request: ExecRequest): Promise<ExecResult> {
    this.sweep(this.clock.nowMs());
    const record = this.requireRecord(id);
    this.requireRunning(record);
    const validated = validateExecRequest(request);
    const started = this.clock.nowMs();
    let output: ExecHandlerResult;
    try {
      output = await this.execHandler(id, validated);
    } catch (error) {
      throw asBrainHandsError(error, 'provider_failed', 'el handler de exec falló');
    }
    const durationMs = this.clock.nowMs() - started;
    if (durationMs > (validated.timeoutMs ?? MAX_EXEC_TIMEOUT_MS)) {
      throw new BrainHandsError('timeout', 'el exec excedió el timeout');
    }
    record.execCount += 1;
    return {
      exitCode: output.exitCode,
      stdout: output.stdout,
      stderr: output.stderr,
      durationMs,
    };
  }

  async writeFiles(id: string, files: readonly FileEntry[]): Promise<void> {
    this.sweep(this.clock.nowMs());
    const record = this.requireRecord(id);
    this.requireRunning(record);
    if (!Array.isArray(files) || files.length === 0) {
      throw new BrainHandsError('invalid_argument', 'se requiere al menos un archivo');
    }
    const pending: { path: string; content: string }[] = [];
    for (const file of files) {
      const path = validateFilePath(file?.path);
      if (typeof file.content !== 'string' || Buffer.byteLength(file.content, 'utf8') > MAX_FILE_BYTES) {
        throw new BrainHandsError('invalid_argument', 'contenido de archivo no válido');
      }
      pending.push({ path, content: file.content });
    }
    for (const file of pending) record.files.set(file.path, file.content);
  }

  async readFile(id: string, path: string): Promise<string> {
    this.sweep(this.clock.nowMs());
    const record = this.requireRecord(id);
    this.requireRunning(record);
    const validated = validateFilePath(path);
    const content = record.files.get(validated);
    if (content === undefined) throw new BrainHandsError('not_found', 'archivo no encontrado');
    return content;
  }

  async destroy(id: string): Promise<void> {
    const record = this.requireRecord(id);
    // La casa nunca se quema, ni siquiera si un llamador pide destruirla.
    if (record.machine.role === 'home') {
      throw new BrainHandsError('conflict', 'la casa no se quema: destroy solo aplica a manos');
    }
    if (record.machine.state === 'destroyed') return;
    record.machine = { ...record.machine, state: 'destroyed' };
    record.destroyedReason = 'explicit';
    record.destroyedAtMs = this.clock.nowMs();
  }

  async reapExpired(nowMs?: number): Promise<readonly string[]> {
    const at = nowMs ?? this.clock.nowMs();
    if (!Number.isInteger(at) || at < 0) {
      throw new BrainHandsError('invalid_argument', 'nowMs debe ser entero >= 0');
    }
    return this.sweep(at);
  }

  // Introspección del adapter en memoria (no forma parte del puerto).
  stats(id: string): MemoryMachineStats {
    const record = this.requireRecord(id);
    return {
      execCount: record.execCount,
      files: [...record.files.keys()],
      destroyedReason: record.destroyedReason,
      destroyedAtMs: record.destroyedAtMs,
    };
  }
}
