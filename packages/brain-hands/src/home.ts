// La casa: Sprite durable. Su estado vive en el disco persistente del Sprite
// (documentado en https://docs.fly.io/sprites/concepts/lifecycle.md: el disco
// persiste, la memoria no). Este módulo nunca destruye la casa y rechaza un
// archivo de estado corrupto en lugar de fingir que está vacío.

import { systemClock, type Clock } from './clock.ts';
import type { AuditSink } from './audit.ts';
import { BrainHandsError } from './errors.ts';
import { validateFilePath } from './paths.ts';
import type { Machine, MachineProvider } from './port.ts';

export const DEFAULT_HOME_NAME = 'casa';
export const DEFAULT_HOME_STATE_PATH = '/.sprite/brain-hands/state.json';
export const HOME_STATE_VERSION = 1 as const;
export const MAX_HOME_VALUE_BYTES = 16 * 1024;

const KEY_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;

export interface HomeState {
  readonly version: 1;
  readonly name: string;
  readonly updatedAtMs: number;
  readonly entries: Readonly<Record<string, string>>;
}

interface MutableHomeState {
  version: 1;
  name: string;
  updatedAtMs: number;
  entries: Record<string, string>;
}

export interface HomeSpriteOptions {
  readonly provider: MachineProvider;
  readonly clock?: Clock;
  readonly name?: string;
  readonly statePath?: string;
  readonly audit?: AuditSink;
}

function cloneState(state: MutableHomeState): HomeState {
  return { ...state, entries: { ...state.entries } };
}

function validateKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new BrainHandsError('invalid_argument', 'clave de estado no válida');
  }
  return key;
}

function validateValue(value: unknown): string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_HOME_VALUE_BYTES) {
    throw new BrainHandsError('invalid_argument', 'valor de estado no válido');
  }
  return value;
}

function parseState(raw: string, expectedName: string): MutableHomeState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BrainHandsError('state_corrupt', 'el estado de la casa no es JSON válido');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BrainHandsError('state_corrupt', 'el estado de la casa no es un objeto');
  }
  const record = parsed as Record<string, unknown>;
  const entries = record['entries'];
  if (record['version'] !== HOME_STATE_VERSION ||
      record['name'] !== expectedName ||
      !Number.isInteger(record['updatedAtMs']) ||
      typeof entries !== 'object' || entries === null || Array.isArray(entries) ||
      Object.values(entries).some((value) => typeof value !== 'string')) {
    throw new BrainHandsError('state_corrupt', 'el estado de la casa tiene un formato desconocido');
  }
  return {
    version: HOME_STATE_VERSION,
    name: expectedName,
    updatedAtMs: record['updatedAtMs'] as number,
    entries: { ...(entries as Record<string, string>) },
  };
}

export class HomeSprite {
  private readonly provider: MachineProvider;
  private readonly clock: Clock;
  private readonly name: string;
  private readonly statePath: string;
  private readonly audit?: AuditSink;
  private machine: Machine | null = null;

  constructor(options: HomeSpriteOptions) {
    this.provider = options.provider;
    this.clock = options.clock ?? systemClock;
    this.name = options.name ?? DEFAULT_HOME_NAME;
    this.statePath = validateFilePath(options.statePath ?? DEFAULT_HOME_STATE_PATH);
    this.audit = options.audit;
  }

  async ensure(): Promise<Machine> {
    if (this.machine !== null && this.machine.state === 'running') return { ...this.machine };
    const existing = await this.provider.list({ role: 'home', name: this.name });
    const running = existing.filter((machine) => machine.state === 'running');
    if (running.length > 1) {
      throw new BrainHandsError('state_corrupt', 'hay más de una casa con el mismo nombre');
    }
    const machine = running[0] ?? await this.provider.create({ name: this.name, role: 'home' });
    if (machine.role !== 'home' || machine.state !== 'running' || machine.expiresAtMs !== null) {
      throw new BrainHandsError('state_corrupt', 'la casa devuelta por el proveedor no es durable');
    }
    this.machine = { ...machine };
    this.audit?.emit({
      type: 'home_ensured',
      atMs: this.clock.nowMs(),
      machineId: machine.id,
      details: { role: 'home', hasMachineId: true },
    });
    return { ...machine };
  }

  private async load(): Promise<MutableHomeState> {
    const machine = await this.ensure();
    let raw: string;
    try {
      raw = await this.provider.readFile(machine.id, this.statePath);
    } catch (error) {
      if (error instanceof BrainHandsError && error.code === 'not_found') {
        return { version: HOME_STATE_VERSION, name: this.name, updatedAtMs: this.clock.nowMs(), entries: {} };
      }
      throw error;
    }
    return parseState(raw, this.name);
  }

  private async persist(state: MutableHomeState): Promise<void> {
    const machine = await this.ensure();
    await this.provider.writeFiles(machine.id, [{ path: this.statePath, content: JSON.stringify(state) }]);
  }

  async snapshot(): Promise<HomeState> {
    return cloneState(await this.load());
  }

  async keys(): Promise<readonly string[]> {
    return Object.keys((await this.load()).entries).sort();
  }

  async has(key: unknown): Promise<boolean> {
    const validated = validateKey(key);
    return Object.hasOwn((await this.load()).entries, validated);
  }

  async get(key: unknown): Promise<string> {
    const validated = validateKey(key);
    const state = await this.load();
    if (!Object.hasOwn(state.entries, validated)) {
      throw new BrainHandsError('not_found', 'clave de estado no encontrada');
    }
    return state.entries[validated] as string;
  }

  async set(key: unknown, value: unknown): Promise<void> {
    const validatedKey = validateKey(key);
    const validatedValue = validateValue(value);
    const state = await this.load();
    state.entries[validatedKey] = validatedValue;
    state.updatedAtMs = this.clock.nowMs();
    await this.persist(state);
    this.audit?.emit({
      type: 'home_written',
      atMs: this.clock.nowMs(),
      machineId: this.machine?.id,
      details: { totalKeys: Object.keys(state.entries).length, valueBytes: Buffer.byteLength(validatedValue, 'utf8') },
    });
  }

  async delete(key: unknown): Promise<void> {
    const validated = validateKey(key);
    const state = await this.load();
    if (!Object.hasOwn(state.entries, validated)) {
      throw new BrainHandsError('not_found', 'clave de estado no encontrada');
    }
    delete state.entries[validated];
    state.updatedAtMs = this.clock.nowMs();
    await this.persist(state);
  }
}
