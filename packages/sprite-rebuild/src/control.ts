// Control de Sprites por API REST y por CLI instalada.
// El token viaja solo en la cabecera authorization; nunca en mensajes ni details.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/api/sprites/create-a-sprite.md
// - https://docs.fly.io/sprites/api/services/create-service.md
// - https://docs.fly.io/sprites/cli/commands.md
// - https://docs.fly.io/sprites/concepts/services.md

import { SpriteRebuildError } from './errors.ts';
import { readJson, SPRITES_API_BASE } from './transport.ts';
import type {
  CommandExecutor,
  CreateSpriteSpec,
  HttpRequest,
  HttpResponse,
  HttpTransport,
  ServiceSpec,
  SpriteControl,
  SpriteView,
} from './types.ts';

const UNSAFE = /[\u0000\r\n]/;

function validateName(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || UNSAFE.test(value)) {
    throw new SpriteRebuildError('invalid_input', `${label} inválido`);
  }
  return value;
}

function validateToken(token: string): string {
  if (typeof token !== 'string' || token.length === 0 || UNSAFE.test(token)) {
    throw new SpriteRebuildError('invalid_input', 'token inválido');
  }
  return token;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown, key: string, allowEmpty: boolean): string {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0)) {
    throw new SpriteRebuildError('api_error', `campo ${key} inválido en la respuesta`);
  }
  return value;
}

function asSpriteView(value: unknown): SpriteView {
  if (!isRecord(value)) {
    throw new SpriteRebuildError('api_error', 'vista de sprite inválida');
  }
  return {
    id: stringField(value.id, 'id', false),
    name: stringField(value.name, 'name', false),
    organization: stringField(value.organization, 'organization', false),
    url: stringField(value.url, 'url', false),
    status: stringField(value.status, 'status', true),
  };
}

function asSpriteList(value: unknown): readonly Record<string, unknown>[] {
  const raw: unknown = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.sprites)
      ? value.sprites
      : undefined;
  if (raw === undefined) {
    throw new SpriteRebuildError('api_error', 'sprite list --json no devolvió una lista');
  }
  const out: Record<string, unknown>[] = [];
  for (const item of raw as unknown[]) {
    if (!isRecord(item)) {
      throw new SpriteRebuildError('api_error', 'entrada inválida en sprite list --json');
    }
    out.push(item);
  }
  return out;
}

function expectStatus(transport: HttpTransport, expected: number, context: string): HttpTransport {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const response = await transport(request);
    if (response.status !== expected) {
      throw new SpriteRebuildError('api_error', `${context}: estado HTTP ${response.status}, esperado ${expected}`, {
        status: response.status,
      });
    }
    return response;
  };
}

export function createApiSpriteControl(options: {
  token: string;
  apiBase?: string;
  transport: HttpTransport;
}): SpriteControl {
  const token = validateToken(options.token);
  if (typeof options.transport !== 'function') {
    throw new SpriteRebuildError('invalid_input', 'transport inválido');
  }
  const base = (options.apiBase ?? SPRITES_API_BASE).replace(/\/+$/, '');
  const headers: Readonly<Record<string, string>> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };

  return {
    async createSprite(spec: CreateSpriteSpec): Promise<SpriteView> {
      const name = validateName(spec.name, 'nombre de sprite');
      const body = JSON.stringify({ name, url_settings: { auth: spec.urlAuth ?? 'sprite' } });
      return await readJson(expectStatus(options.transport, 201, 'crear sprite'), {
        method: 'POST',
        url: `${base}/v1/sprites`,
        headers,
        body,
      }, asSpriteView);
    },

    async registerService(sprite: string, spec: ServiceSpec): Promise<void> {
      const spriteName = validateName(sprite, 'nombre de sprite');
      const serviceName = validateName(spec.name, 'nombre de service');
      const cmd = validateName(spec.cmd, 'cmd');
      const payload: Record<string, unknown> = {
        cmd,
        args: [...spec.args],
        needs: spec.needs === undefined ? [] : [...spec.needs],
      };
      if (spec.httpPort !== undefined) payload.http_port = spec.httpPort;
      if (spec.dir !== undefined) payload.dir = spec.dir;
      if (spec.env !== undefined) payload.env = { ...spec.env };
      await readJson(expectStatus(options.transport, 200, 'registrar service'), {
        method: 'PUT',
        url: `${base}/v1/sprites/${encodeURIComponent(spriteName)}/services/${encodeURIComponent(serviceName)}`,
        headers,
        body: JSON.stringify(payload),
      }, (value) => {
        if (!isRecord(value)) {
          throw new SpriteRebuildError('api_error', 'respuesta de service inválida');
        }
      });
    },
  };
}

export function createCliSpriteControl(executor: CommandExecutor): SpriteControl {
  if (typeof executor !== 'function') {
    throw new SpriteRebuildError('invalid_input', 'executor inválido');
  }

  async function run(argv: readonly string[], context: string): Promise<string> {
    const result = await executor({ argv });
    if (result.exitCode !== 0) {
      throw new SpriteRebuildError('api_error', `${context} falló con código ${result.exitCode}`, {
        status: result.exitCode,
        details: { exitCode: result.exitCode, stderr: result.stderr.slice(0, 2000) },
      });
    }
    return result.stdout;
  }

  return {
    async createSprite(spec: CreateSpriteSpec): Promise<SpriteView> {
      const name = validateName(spec.name, 'nombre de sprite');
      const argv: string[] = ['sprite', 'create', name, '--skip-console'];
      if (spec.org !== undefined) argv.push('-o', validateName(spec.org, 'organización'));
      for (const label of spec.labels ?? []) argv.push('--label', validateName(label, 'label'));
      await run(argv, 'sprite create');

      const listArgv: string[] = ['sprite', 'list', '--json'];
      if (spec.org !== undefined) listArgv.push('-o', validateName(spec.org, 'organización'));
      const stdout = await run(listArgv, 'sprite list');
      let value: unknown;
      try {
        value = JSON.parse(stdout);
      } catch (cause) {
        throw new SpriteRebuildError('api_error', 'sprite list --json devolvió JSON inválido', { cause });
      }
      const found = asSpriteList(value).find((item) => item.name === name);
      if (found === undefined) {
        throw new SpriteRebuildError('api_error', `sprite ${name} no aparece en sprite list --json`);
      }
      return asSpriteView(found);
    },

    async registerService(sprite: string, spec: ServiceSpec): Promise<void> {
      validateName(sprite, 'nombre de sprite');
      const serviceName = validateName(spec.name, 'nombre de service');
      const argv: string[] = [
        'sprite-env',
        'services',
        'create',
        serviceName,
        '--cmd',
        validateName(spec.cmd, 'cmd'),
        '--args',
        [...spec.args].join(','),
        '--no-stream',
      ];
      if (spec.httpPort !== undefined) argv.push('--http-port', String(spec.httpPort));
      if (spec.dir !== undefined) argv.push('--dir', spec.dir);
      if (spec.needs !== undefined) {
        argv.push('--needs', spec.needs.map((need) => validateName(need, 'dependencia')).join(','));
      }
      if (spec.env !== undefined) {
        const pairs = Object.entries(spec.env).map(([key, value]) => {
          if (UNSAFE.test(key) || UNSAFE.test(value) || key.includes(',') || value.includes(',')) {
            throw new SpriteRebuildError('invalid_input', 'variable de entorno inválida');
          }
          return `${key}=${value}`;
        });
        if (pairs.length > 0) argv.push('--env', pairs.join(','));
      }
      await run(argv, 'sprite-env services create');
    },
  };
}
