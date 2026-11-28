// Dobles de prueba del puerto de checkpoints. Sin I/O, reloj inyectable y
// ejecutores falsos: la suite de contrato corre igual contra CLI, gateway o
// cualquier implementación nueva del puerto.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints

import {
  CheckpointError,
  assertValidCheckpointId,
  type CheckpointControl,
  type CheckpointInfo,
  type Command,
  type CommandExecutor,
  type CommandResult,
  type CreateInput,
  type FileStore,
  type LedgerEntry,
  type ListOptions,
} from './port.ts';
import { createCheckpointManager, type ManagerOptions } from './core.ts';

export interface FakeCommandExecutor extends CommandExecutor {
  readonly calls: readonly Command[];
  setHandler(handler: (command: Command) => CommandResult | Promise<CommandResult>): void;
}

// Ejecutor falso: registra cada argv y devuelve lo que le indique el test.
export function createFakeCommandExecutor(
  handler: (command: Command) => CommandResult | Promise<CommandResult> = () => ({ stdout: '', stderr: '', exitCode: 0 }),
): FakeCommandExecutor {
  const calls: Command[] = [];
  let current = handler;
  return {
    name: 'fake-command',
    calls,
    setHandler(next) {
      current = next;
    },
    async run(command) {
      calls.push(command);
      return await current(command);
    },
  };
}

export interface FakeControlOptions {
  readonly now?: () => Date;
  readonly initial?: readonly CheckpointInfo[];
}

export interface FakeCheckpointControl extends CheckpointControl {
  readonly restored: readonly string[];
}

// Control en memoria con semántica cercana a la CLI: IDs secuenciales v0, v1...
export function createFakeControl(options: FakeControlOptions = {}): FakeCheckpointControl {
  const now = options.now ?? (() => new Date());
  const items: CheckpointInfo[] = (options.initial ?? []).map((item) => ({ ...item }));
  const restored: string[] = [];
  let next = items.reduce((max, item) => {
    const version = /^v(\d+)$/.exec(item.id);
    return version === null ? max : Math.max(max, Number(version[1]) + 1);
  }, 0);

  return {
    name: 'fake-control',
    restored,
    async create(input: CreateInput) {
      if (input.comment.trim() === '') throw new CheckpointError('invalid', 'comentario vacío');
      const info: CheckpointInfo = {
        id: `v${next++}`,
        comment: input.comment,
        createdAt: now().toISOString(),
        automatic: false,
        raw: `Checkpoint created: v${next - 1}`,
      };
      items.push(info);
      return info;
    },
    async list(listOptions: ListOptions = {}) {
      return items.filter((item) => listOptions.includeAuto === true || !item.automatic);
    },
    async restore(id: string) {
      assertValidCheckpointId(id);
      if (!items.some((item) => item.id === id)) {
        throw new CheckpointError('not_found', `checkpoint ${id} no existe`);
      }
      restored.push(id);
      return { raw: `Restored ${id}` };
    },
  };
}

export interface FakeFileStore extends FileStore {
  readonly files: ReadonlyMap<string, string>;
  seed(path: string, content: string): void;
}

// Filesystem en memoria. `not_found` es un error tipado, no una cadena vacía.
export function createFakeFileStore(seed: Readonly<Record<string, string>> = {}): FakeFileStore {
  const files = new Map<string, string>(Object.entries(seed));
  return {
    files,
    seed(path, content) {
      files.set(path, content);
    },
    async readText(path) {
      const value = files.get(path);
      if (value === undefined) throw new CheckpointError('not_found', `archivo no encontrado: ${path}`);
      return value;
    },
    async writeText(path, content) {
      files.set(path, content);
    },
    async appendText(path, content) {
      files.set(path, (files.get(path) ?? '') + content);
    },
    async exists(path) {
      return files.has(path);
    },
  };
}

export interface FakeRuntime {
  readonly control: FakeCheckpointControl;
  readonly files: FakeFileStore;
  readonly manager: ReturnType<typeof createCheckpointManager>;
  readonly ledgerPath: string;
}

export function createFakeRuntime(
  options: Omit<ManagerOptions, 'control' | 'files'> & {
    readonly control?: FakeCheckpointControl;
    readonly files?: FakeFileStore;
  } = {},
): FakeRuntime {
  const control = options.control ?? createFakeControl({ now: options.now });
  const files = options.files ?? createFakeFileStore();
  const ledgerPath = options.ledgerPath ?? './bitacora.jsonl';
  const manager = createCheckpointManager({ control, files, ledgerPath, now: options.now });
  return { control, files, manager, ledgerPath };
}

export function ledgerText(entries: readonly LedgerEntry[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join('\n') + (entries.length === 0 ? '' : '\n');
}
