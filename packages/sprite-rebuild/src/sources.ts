// Fuentes de reconstrucción: git preinstalado, archivos remotos e índice.
// URL de la API del gateway de conectores:
// https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
// El gateway adjunta la credencial almacenada en la organización; este cliente
// nunca registra el body remoto ni el token.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/quickstart.md
// - https://docs.fly.io/sprites/concepts/connectors.md

import { SpriteRebuildError } from './errors.ts';
import { validateWritePath } from './executor.ts';
import { readJson, resolveRemoteEndpoint } from './transport.ts';
import type {
  CommandExecutor,
  FileWriter,
  GitSourceSpec,
  HttpRequest,
  HttpTransport,
  IndexEntry,
  IndexSpec,
  RemoteFileSpec,
  RemoteSourceRef,
} from './types.ts';

const UNSAFE = /[\u0000\r\n]/;

function validateArg(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || UNSAFE.test(value)) {
    throw new SpriteRebuildError('invalid_input', `${label} inválido`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function endpointRequest(source: RemoteSourceRef): HttpRequest {
  const endpoint = resolveRemoteEndpoint(source.auth, source.path);
  const request: HttpRequest = {
    method: source.method ?? 'GET',
    url: endpoint.url,
    headers: endpoint.headers,
    ...(source.timeoutMs === undefined ? {} : { timeoutMs: source.timeoutMs }),
  };
  if (source.body !== undefined) {
    return { ...request, body: source.body };
  }
  return request;
}

function asEntries(value: unknown): readonly IndexEntry[] {
  const raw: unknown = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.entries)
      ? value.entries
      : undefined;
  if (raw === undefined) {
    throw new SpriteRebuildError('invalid_input', 'índice inválido: se esperaba una lista de entradas');
  }
  const out: IndexEntry[] = [];
  for (const [position, item] of (raw as unknown[]).entries()) {
    if (!isRecord(item)) {
      throw new SpriteRebuildError('invalid_input', `entrada ${position} inválida`);
    }
    const id = item.id;
    const path = item.path;
    const content = item.content;
    if (typeof id !== 'string' || id.length === 0) {
      throw new SpriteRebuildError('invalid_input', `id inválido en entrada ${position}`);
    }
    if (typeof path !== 'string' || path.length === 0) {
      throw new SpriteRebuildError('invalid_input', `path inválido en entrada ${position}`);
    }
    if (typeof content !== 'string') {
      throw new SpriteRebuildError('invalid_input', `content inválido en entrada ${position}`);
    }
    out.push({ id, path, content });
  }
  return out;
}

export async function cloneGit(executor: CommandExecutor, spec: GitSourceSpec): Promise<string> {
  const repoUrl = validateArg(spec.repoUrl, 'repoUrl');
  const dest = validateArg(spec.dest, 'dest');
  const ref = spec.ref === undefined ? undefined : validateArg(spec.ref, 'ref');
  const argv: string[] = ['git', 'clone', ...(ref === undefined ? [] : ['--branch', ref]), '--', repoUrl, dest];
  const result = await executor({ argv });
  if (result.exitCode !== 0) {
    throw new SpriteRebuildError('executor_failed', `git clone terminó con código ${result.exitCode}`, {
      details: { exitCode: result.exitCode, command: 'git', stderr: result.stderr.slice(0, 2000) },
    });
  }
  return dest;
}

export async function fetchRemoteFiles(
  deps: { transport: HttpTransport; files: FileWriter },
  specs: readonly RemoteFileSpec[],
): Promise<readonly string[]> {
  const written: string[] = [];
  for (const spec of specs) {
    const response = await deps.transport(endpointRequest(spec.source));
    if (response.status < 200 || response.status >= 300) {
      throw new SpriteRebuildError('api_error', `respuesta HTTP ${response.status} al descargar ${spec.path}`, {
        status: response.status,
      });
    }
    const path = validateWritePath(spec.path);
    await deps.files.write(path, response.body);
    written.push(path);
  }
  return written;
}

export async function hydrateIndex(
  deps: { transport: HttpTransport; files: FileWriter },
  specs: readonly IndexSpec[],
): Promise<readonly string[]> {
  const written: string[] = [];
  for (const spec of specs) {
    const name = validateArg(spec.name, 'nombre de índice');
    if (name.includes('/') || name.includes('\\')) {
      throw new SpriteRebuildError('invalid_input', 'nombre de índice inválido');
    }
    const entries = await readJson(deps.transport, endpointRequest(spec.source), asEntries);
    for (const entry of entries) {
      const path = validateWritePath(entry.path);
      await deps.files.write(path, entry.content);
      written.push(path);
    }
    const manifestPath = validateWritePath(spec.outputPath ?? `.sprite-rebuild/index/${name}.json`);
    const manifest = JSON.stringify({
      name,
      entries: entries.map((entry) => ({ id: entry.id, path: entry.path })),
    }, null, 2);
    await deps.files.write(manifestPath, manifest);
    written.push(manifestPath);
  }
  return written;
}
