// Ejecutor de comandos y escritor de archivos para el reconstructor de Sprites.
// Sin shell, sin impresión en consola y sin exponer variables de entorno en errores.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/quickstart.md
// - https://docs.fly.io/sprites/cli/commands.md
// - https://docs.fly.io/sprites/concepts/services.md

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { SpriteRebuildError } from './errors.ts';
import type { CommandExecutor, CommandRequest, CommandResult, FileWriter } from './types.ts';

const UNSAFE = /[\u0000\r\n]/;

function validateCommand(argv: readonly string[]): string {
  const command = argv[0];
  if (typeof command !== 'string' || command.length === 0 || UNSAFE.test(command)) {
    throw new SpriteRebuildError('invalid_input', 'comando inválido');
  }
  return command;
}

export function createNodeCommandExecutor(
  options: { cwd?: string; env?: Readonly<Record<string, string>> } = {},
): CommandExecutor {
  return async (request: CommandRequest): Promise<CommandResult> => {
    const command = validateCommand(request.argv);
    if (request.timeoutMs !== undefined && (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0)) {
      throw new SpriteRebuildError('invalid_input', 'timeoutMs inválido');
    }
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (options.env !== undefined) Object.assign(env, options.env);
    if (request.env !== undefined) Object.assign(env, request.env);

    const child = spawn(command, request.argv.slice(1), {
      shell: false,
      cwd: request.cwd ?? options.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    if (request.stdin !== undefined) {
      child.stdin?.on('error', () => undefined);
      child.stdin?.write(request.stdin, 'utf8');
    }
    child.stdin?.end();

    return await new Promise<CommandResult>((resolvePromise, rejectPromise) => {
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (request.timeoutMs !== undefined) {
        timer = setTimeout(() => {
          timedOut = true;
          child.kill();
        }, request.timeoutMs);
      }
      child.on('error', (cause) => {
        if (timer !== undefined) clearTimeout(timer);
        rejectPromise(new SpriteRebuildError('executor_failed', `fallo al ejecutar ${command}`, {
          cause,
          details: { command },
        }));
      });
      child.on('close', (code) => {
        if (timer !== undefined) clearTimeout(timer);
        if (timedOut) {
          rejectPromise(new SpriteRebuildError('timeout', `tiempo de espera agotado para ${command}`));
          return;
        }
        const exitCode = code ?? 1;
        if (exitCode !== 0) {
          rejectPromise(new SpriteRebuildError('executor_failed', `${command} terminó con código ${exitCode}`, {
            details: { exitCode, command, stderr: stderr.slice(0, 2000) },
          }));
          return;
        }
        resolvePromise({ exitCode: 0, stdout, stderr });
      });
    });
  };
}

export function validateWritePath(path: string): string {
  if (typeof path !== 'string' || path.length === 0) {
    throw new SpriteRebuildError('invalid_input', 'ruta de escritura vacía');
  }
  if (path.includes('\u0000') || path.includes('\r') || path.includes('\n')) {
    throw new SpriteRebuildError('invalid_input', 'ruta de escritura con caracteres prohibidos');
  }
  const normalized = path.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new SpriteRebuildError('invalid_input', 'ruta de escritura absoluta');
  }
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new SpriteRebuildError('invalid_input', 'ruta de escritura con segmento inválido');
    }
  }
  return segments.join('/');
}

export function createFsFileWriter(root: string): FileWriter {
  if (typeof root !== 'string' || root.length === 0 || UNSAFE.test(root)) {
    throw new SpriteRebuildError('invalid_input', 'raíz de escritura inválida');
  }
  const rootPath = resolve(root);
  const prefix = rootPath.endsWith(sep) ? rootPath : `${rootPath}${sep}`;
  return {
    async write(path: string, content: string): Promise<void> {
      const relative = validateWritePath(path);
      const target = resolve(rootPath, ...relative.split('/'));
      if (target !== rootPath && !target.startsWith(prefix)) {
        throw new SpriteRebuildError('invalid_input', 'ruta fuera de la raíz de escritura');
      }
      if (typeof content !== 'string') {
        throw new SpriteRebuildError('invalid_input', 'contenido de escritura inválido');
      }
      await mkdir(rootPath, { recursive: true });
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    },
  };
}
