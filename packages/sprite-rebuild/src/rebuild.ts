// Reconstrucción de un Sprite desde git, fuentes remotas e índice.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/quickstart.md
// - https://docs.fly.io/sprites/cli/commands.md
// - https://docs.fly.io/sprites/concepts/services.md
// - https://docs.fly.io/sprites/api/sprites/create-a-sprite.md
// Sin credenciales incrustadas: ni los pasos ni los mensajes incluyen tokens.

import { SpriteRebuildError, isSpriteRebuildError } from './errors.ts';
import type { SpriteRebuildErrorCode } from './errors.ts';
import type {
  CommandRequest,
  CommandResult,
  HealthSpec,
  HttpRequest,
  HttpResponse,
  HttpTransport,
  IndexEntry,
  RebuildDeps,
  RebuildPlan,
  RebuildResult,
  RebuildStep,
  RemoteSourceRef,
} from './types.ts';
import { joinUrlPath, readJson, resolveRemoteEndpoint } from './transport.ts';

const UNSAFE = /[\u0000\r\n]/;
const WHITESPACE = /\s/;
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || UNSAFE.test(value)) {
    throw new SpriteRebuildError('invalid_input', `${label} inválido`);
  }
  return value;
}

function validateSpriteName(value: unknown): string {
  const name = requireText(value, 'nombre de sprite');
  if (WHITESPACE.test(name)) {
    throw new SpriteRebuildError('invalid_input', 'nombre de sprite inválido');
  }
  return name;
}

function validatePath(value: unknown, label: string): string {
  const path = requireText(value, label);
  if (path.includes('..') || path.startsWith('/') || path.startsWith('\\') || WINDOWS_ABSOLUTE.test(path)) {
    throw new SpriteRebuildError('invalid_input', `${label} inválido`);
  }
  return path;
}

function failAs(error: unknown, code: SpriteRebuildErrorCode, context: string): never {
  if (isSpriteRebuildError(error)) throw error;
  throw new SpriteRebuildError(code, `${context} falló de forma inesperada`, { cause: error });
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SpriteRebuildError('api_error', `${label} inválido`);
  }
  return value as Record<string, unknown>;
}

function validateEntries(value: unknown): readonly IndexEntry[] {
  const raw = Array.isArray(value) ? value : asRecord(value, 'índice')['entries'];
  if (!Array.isArray(raw)) {
    throw new SpriteRebuildError('api_error', 'índice inválido');
  }
  return raw.map((item) => {
    const record = asRecord(item, 'entrada de índice');
    const id = requireText(record['id'], 'id de entrada');
    const path = validatePath(record['path'], 'path de entrada');
    const content = record['content'];
    if (typeof content !== 'string') {
      throw new SpriteRebuildError('api_error', 'contenido de entrada inválido');
    }
    return { id, path, content };
  });
}

async function runCommand(deps: RebuildDeps, argv: readonly string[], context: string): Promise<void> {
  const request: CommandRequest = { argv };
  let result: CommandResult;
  try {
    result = await deps.executor(request);
  } catch (cause) {
    failAs(cause, 'executor_failed', context);
  }
  if (result.exitCode !== 0) {
    throw new SpriteRebuildError('executor_failed', `${context} terminó con código ${result.exitCode}`, {
      details: { exitCode: result.exitCode },
    });
  }
}

async function fetchRemote(deps: RebuildDeps, source: RemoteSourceRef, label: string): Promise<HttpResponse> {
  const endpoint = resolveRemoteEndpoint(source.auth, source.path);
  const method = source.method ?? 'GET';
  const request: HttpRequest = {
    method, url: endpoint.url, headers: endpoint.headers,
    ...(source.body === undefined ? {} : { body: source.body }),
    ...(source.timeoutMs === undefined ? {} : { timeoutMs: source.timeoutMs }),
  };
  let response: HttpResponse;
  try {
    response = await deps.transport(request);
  } catch (cause) {
    failAs(cause, 'transport_failed', label);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new SpriteRebuildError('api_error', `${label}: respuesta HTTP ${response.status}`, {
      status: response.status,
      details: { status: response.status },
    });
  }
  return response;
}

async function writeFile(deps: RebuildDeps, path: string, content: string): Promise<void> {
  try {
    await deps.files.write(path, content);
  } catch (cause) {
    failAs(cause, 'invalid_input', `escritura de ${path}`);
  }
}

export async function rebuildSprite(plan: RebuildPlan, deps: RebuildDeps): Promise<RebuildResult> {
  const spriteName = validateSpriteName(plan.sprite.name);
  requireText(plan.service.name, 'nombre de servicio');
  requireText(plan.service.cmd, 'cmd del servicio');
  requireText(plan.git.repoUrl, 'repoUrl');
  requireText(plan.git.dest, 'dest');
  if (plan.git.ref !== undefined) requireText(plan.git.ref, 'ref');
  for (const label of plan.sprite.labels ?? []) requireText(label, 'etiqueta');

  const files = plan.files ?? [];
  for (const file of files) validatePath(file.path, 'path de archivo');
  const indexes = plan.index ?? [];
  for (const spec of indexes) {
    const name = requireText(spec.name, 'nombre de índice');
    if (name.includes('/') || name.includes('\\') || name.includes('..')) {
      throw new SpriteRebuildError('invalid_input', 'nombre de índice inválido');
    }
    if (spec.outputPath !== undefined) validatePath(spec.outputPath, 'outputPath');
  }

  const steps: RebuildStep[] = [];

  let sprite;
  try {
    sprite = await deps.control.createSprite(plan.sprite);
  } catch (cause) {
    failAs(cause, 'api_error', 'creación del sprite');
  }
  steps.push({ name: 'create-sprite', detail: spriteName });

  let labelIndex = 0;
  for (const label of plan.sprite.labels ?? []) {
    labelIndex += 1;
    await runCommand(
      deps,
      ['sprite', 'config', 'update', '-s', spriteName, '--label', label],
      `etiqueta ${labelIndex}`,
    );
    steps.push({ name: 'label', detail: `etiqueta ${labelIndex}` });
  }

  const cloneArgv = [
    'git',
    'clone',
    ...(plan.git.ref === undefined ? [] : ['--branch', plan.git.ref]),
    '--',
    plan.git.repoUrl,
    plan.git.dest,
  ];
  await runCommand(deps, cloneArgv, 'git clone');
  steps.push({ name: 'git-clone', detail: plan.git.dest });

  for (const file of files) {
    const response = await fetchRemote(deps, file.source, `archivo ${file.path}`);
    await writeFile(deps, file.path, response.body);
    steps.push({ name: 'remote-file', detail: file.path });
  }

  for (const spec of indexes) {
    const endpoint = resolveRemoteEndpoint(spec.source.auth, spec.source.path);
    const method = spec.source.method ?? 'GET';
    const request: HttpRequest = {
      method, url: endpoint.url, headers: endpoint.headers,
      ...(spec.source.body === undefined ? {} : { body: spec.source.body }),
      ...(spec.source.timeoutMs === undefined ? {} : { timeoutMs: spec.source.timeoutMs }),
    };
    const entries = await readJson(deps.transport, request, validateEntries);
    for (const entry of entries) await writeFile(deps, entry.path, entry.content);
    const manifest = {
      name: spec.name,
      count: entries.length,
      entries: entries.map((entry) => ({ id: entry.id, path: entry.path })),
    };
    const outputPath = spec.outputPath ?? `.sprite-rebuild/index/${spec.name}.json`;
    validatePath(outputPath, 'outputPath');
    await writeFile(deps, outputPath, `${JSON.stringify(manifest, null, 2)}\n`);
    steps.push({ name: 'index', detail: `${spec.name}: ${entries.length} entradas` });
  }

  try {
    await deps.control.registerService(sprite.name, plan.service);
  } catch (cause) {
    failAs(cause, 'api_error', 'registro del servicio');
  }
  steps.push({ name: 'register-service', detail: plan.service.name });

  const health = await checkHealth(deps.transport, sprite.url, plan.health, deps.sleep);
  steps.push({ name: 'health', detail: `${health.status} en ${health.attempts} intentos` });

  return {
    sprite,
    steps,
    health: { url: sprite.url, status: health.status, attempts: health.attempts },
  };
}

export async function checkHealth(
  transport: HttpTransport,
  url: string,
  spec: HealthSpec = {},
  sleep: (ms: number) => Promise<void> = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
): Promise<{ status: number; attempts: number }> {
  const path = spec.path ?? '/';
  const expected = spec.expectedStatus ?? 200;
  const attempts = spec.attempts ?? 3;
  const intervalMs = spec.intervalMs ?? 500;
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new SpriteRebuildError('invalid_input', 'attempts debe ser un entero positivo');
  }
  const target = joinUrlPath(url, path);
  let lastStatus = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response: HttpResponse;
    try {
      response = await transport({
        method: 'GET', url: target, headers: {},
        ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
      });
    } catch (cause) {
      failAs(cause, 'transport_failed', 'health check');
    }
    lastStatus = response.status;
    if (response.status === expected) return { status: response.status, attempts: attempt };
    if (attempt < attempts) await sleep(intervalMs);
  }
  throw new SpriteRebuildError('health_check_failed', `health check falló tras ${attempts} intentos`, {
    status: lastStatus,
    details: { attempts, expected, status: lastStatus },
  });
}
