// Doubles fieles y sin I/O para los puertos del reconstructor de Sprites.
// Mismo orden de registro y mismas validaciones que los adapters reales.

import { SpriteRebuildError } from './errors.ts';
import type {
  CommandExecutor,
  CommandRequest,
  CommandResult,
  CreateSpriteSpec,
  FileWriter,
  HttpRequest,
  HttpResponse,
  HttpTransport,
  ReportSink,
  ServiceSpec,
  SpriteControl,
  SpriteView,
} from './types.ts';

const UNSAFE = /[\u0000\r\n]/;
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;

function normalizePath(path: string): string {
  if (typeof path !== 'string' || path.length === 0 || UNSAFE.test(path) || path.includes('..')) {
    throw new SpriteRebuildError('invalid_input', 'path inválido');
  }
  if (path.startsWith('/') || path.startsWith('\\') || WINDOWS_ABSOLUTE.test(path)) {
    throw new SpriteRebuildError('invalid_input', 'path inválido');
  }
  const normalized = path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (normalized.length === 0) {
    throw new SpriteRebuildError('invalid_input', 'path inválido');
  }
  return normalized;
}

export function createFakeExecutor(
  handler?: (req: CommandRequest) => CommandResult | Promise<CommandResult>,
): CommandExecutor & { calls: CommandRequest[] } {
  const calls: CommandRequest[] = [];
  return Object.assign(
    async (request: CommandRequest): Promise<CommandResult> => {
      calls.push(request);
      return handler === undefined ? { exitCode: 0, stdout: '', stderr: '' } : await handler(request);
    },
    { calls },
  );
}

export function createFakeTransport(
  handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>,
): HttpTransport & { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  return Object.assign(
    async (request: HttpRequest): Promise<HttpResponse> => {
      calls.push(request);
      return await handler(request);
    },
    { calls },
  );
}

export function createMemoryFileWriter(): FileWriter & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return Object.assign(
    {
      async write(path: string, content: string): Promise<void> {
        files.set(normalizePath(path), content);
      },
    },
    { files },
  );
}

export function createMemoryReportSink(): ReportSink & { reports: Map<string, string> } {
  const reports = new Map<string, string>();
  return Object.assign(
    {
      async write(name: string, content: string): Promise<void> {
        reports.set(name, content);
      },
    },
    { reports },
  );
}

export function createFakeSpriteControl(
  options: { urlFor?: (name: string) => string } = {},
): SpriteControl & { created: CreateSpriteSpec[]; services: { sprite: string; spec: ServiceSpec }[] } {
  const created: CreateSpriteSpec[] = [];
  const services: { sprite: string; spec: ServiceSpec }[] = [];
  return Object.assign(
    {
      async createSprite(spec: CreateSpriteSpec): Promise<SpriteView> {
        created.push(spec);
        return {
          id: `sprite-${spec.name}`,
          name: spec.name,
          organization: 'demo',
          url: options.urlFor?.(spec.name) ?? `https://${spec.name}-demo.sprites.app`,
          status: 'running',
        };
      },
      async registerService(sprite: string, spec: ServiceSpec): Promise<void> {
        services.push({ sprite, spec });
      },
    },
    { created, services },
  );
}
