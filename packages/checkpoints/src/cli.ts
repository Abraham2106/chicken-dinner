// Cliente CLI de checkpoints de Sprites. Dos modos documentados: `sprite` desde
// fuera y `sprite-env` desde adentro del Sprite (agentes y scripts). El ejecutor
// es inyectable; el de por defecto usa node:child_process sin shell.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints
// Referencia de flags: https://docs.fly.io/sprites/cli/commands.md#checkpoints
// Ninguna credencial se lee, escribe ni registra aquí: la CLI ya tiene la suya.

import { spawn } from 'node:child_process';

import {
  CheckpointError,
  assertValidCheckpointId,
  type CheckpointControl,
  type CheckpointInfo,
  type Command,
  type CommandExecutor,
  type CommandResult,
  type CreateInput,
  type ListOptions,
} from './port.ts';

export type CliMode = 'sprite' | 'sprite-env';

export interface CliControlOptions {
  readonly executor: CommandExecutor;
  readonly mode?: CliMode;
  readonly sprite?: string;
  readonly org?: string;
}

export interface ProcessExecutorOptions {
  readonly name?: string;
  readonly maxBufferBytes?: number;
}

// Ejecutor real de procesos. `argv` se pasa tal cual (sin shell) para que un
// comentario con comillas o metacaracteres nunca se interprete como comando.
export function createProcessCommandExecutor(options: ProcessExecutorOptions = {}): CommandExecutor {
  const limit = options.maxBufferBytes ?? 8 * 1024 * 1024;
  return {
    name: options.name ?? 'process',
    async run(command: Command): Promise<CommandResult> {
      const program = command.argv[0];
      if (program === undefined || program === '') {
        throw new CheckpointError('invalid', 'argv vacío');
      }
      const child = spawn(program, [...command.argv.slice(1)], {
        cwd: command.cwd,
        env: { ...process.env, ...command.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdoutBytes += Buffer.byteLength(chunk, 'utf8');
        if (stdoutBytes <= limit) stdout += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        stderrBytes += Buffer.byteLength(chunk, 'utf8');
        if (stderrBytes <= limit) stderr += chunk;
      });
      if (command.stdin !== undefined) child.stdin.end(command.stdin);
      else child.stdin.end();

      const exitCode = await new Promise<number>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => resolve(code ?? 1));
      });
      if (stdoutBytes > limit || stderrBytes > limit) {
        throw new CheckpointError('too_large', 'salida de la CLI mayor al buffer permitido');
      }
      return { stdout, stderr, exitCode };
    },
  };
}

function parseId(text: string): string | null {
  const match = /(?:^|[\s:])(v\d+|auto-[A-Za-z0-9_.-]+)(?=\s|$)/.exec(text);
  return match?.[1] ?? null;
}

function parseInfo(raw: string, id: string): CheckpointInfo {
  const commentMatch = /(?:comment|comentario)\s*[:=]\s*(.+)$/i.exec(raw);
  const automatic = id.startsWith('auto-');
  return {
    id,
    comment: commentMatch?.[1]?.trim() ?? null,
    createdAt: null,
    automatic,
    raw,
  };
}

// Parser tolerante: la documentación no fija el formato tabular de `list`.
// Una salida sin IDs y sin un mensaje explícito de "sin checkpoints" es error
// de parseo, nunca una lista vacía que finja que todo salió bien.
export function parseCheckpointList(output: string): readonly CheckpointInfo[] {
  const text = output.trim();
  if (text === '') throw new CheckpointError('unexpected_output', 'la CLI de checkpoints no devolvió salida');
  if (/^(no|sin)\s+(hay\s+)?checkpoints?\b/i.test(text)) return [];
  // Dentro de un Sprite, `sprite-env checkpoints list` devuelve JSON (comprobado
  // el 29 nov 2026): [{"id":"v1","create_time":"…","comment":"…","is_auto":false},
  // {"id":"Current",…}]. "Current" es el estado vivo, no un checkpoint.
  if (text.startsWith('[')) return parseCheckpointJson(text);
  const seen = new Set<string>();
  const items: CheckpointInfo[] = [];
  for (const line of text.split(/\r?\n/)) {
    const id = parseId(line);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    items.push(parseInfo(line, id));
  }
  if (items.length === 0) {
    throw new CheckpointError('parse', `no se pudo interpretar el listado de checkpoints: ${text.slice(0, 200)}`);
  }
  items.sort((a, b) => checkpointOrder(a.id) - checkpointOrder(b.id) || a.id.localeCompare(b.id));
  return items;
}

function parseCheckpointJson(text: string): readonly CheckpointInfo[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new CheckpointError('parse', `listado JSON de checkpoints inválido: ${text.slice(0, 200)}`, { cause });
  }
  if (!Array.isArray(raw)) throw new CheckpointError('parse', 'el listado JSON de checkpoints no es una lista');
  const items: CheckpointInfo[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) throw new CheckpointError('parse', 'entrada de checkpoint inválida');
    const item = entry as Record<string, unknown>;
    if (typeof item['id'] !== 'string') throw new CheckpointError('parse', 'checkpoint sin id');
    if (item['id'] === 'Current') continue;
    assertValidCheckpointId(item['id']);
    items.push({
      id: item['id'],
      comment: typeof item['comment'] === 'string' ? item['comment'] : null,
      createdAt: typeof item['create_time'] === 'string' ? item['create_time'] : null,
      automatic: item['is_auto'] === true,
      raw: JSON.stringify(item),
    });
  }
  items.sort((a, b) => checkpointOrder(a.id) - checkpointOrder(b.id) || a.id.localeCompare(b.id));
  return items;
}

function checkpointOrder(id: string): number {
  if (id.startsWith('auto-')) return Number.MAX_SAFE_INTEGER;
  return Number(id.slice(1));
}

function assertOk(result: CommandResult, context: string): string {
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim().slice(0, 300);
    throw new CheckpointError('transport', `${context}: la CLI terminó con código ${result.exitCode}${detail ? ` (${detail})` : ''}`);
  }
  return result.stdout.trim();
}

export function createCliControl(options: CliControlOptions): CheckpointControl {
  const mode: CliMode = options.mode ?? 'sprite';
  const program = mode === 'sprite' ? 'sprite' : 'sprite-env';
  const scopedArgs: string[] = [];
  if (mode === 'sprite') {
    if (options.org !== undefined && options.org !== '') scopedArgs.push('-o', options.org);
    if (options.sprite !== undefined && options.sprite !== '') scopedArgs.push('-s', options.sprite);
  }

  const route = (parts: readonly string[]): readonly string[] => [
    program,
    ...scopedArgs,
    ...(mode === 'sprite' ? ['checkpoint'] : ['checkpoints']),
    ...parts,
  ];

  return {
    name: `cli:${mode}`,
    async create(input: CreateInput): Promise<CheckpointInfo> {
      if (input.comment.trim() === '') {
        throw new CheckpointError('invalid', 'un checkpoint debe tener comentario');
      }
      const result = await options.executor.run({
        argv: route(['create', '--comment', input.comment]),
      });
      const out = assertOk(result, 'checkpoint create');
      const id = parseId(out);
      if (id === null) throw new CheckpointError('unexpected_output', `checkpoint create no devolvió un ID: ${out.slice(0, 200)}`);
      return parseInfo(out, id);
    },
    async list(listOptions: ListOptions = {}): Promise<readonly CheckpointInfo[]> {
      const parts = ['list'];
      if (listOptions.includeAuto === true) parts.push('--include-auto');
      const result = await options.executor.run({ argv: route(parts) });
      return parseCheckpointList(assertOk(result, 'checkpoint list'));
    },
    async restore(id: string): Promise<{ readonly raw: string }> {
      const result = await options.executor.run({ argv: route(['restore', id]) });
      return { raw: assertOk(result, `restore ${id}`) };
    },
  };
}
