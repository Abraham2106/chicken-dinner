// Descubrimiento y sondeo de conectores del gateway de Sprites.
// Documentación oficial consultada:
// - https://docs.fly.io/sprites/concepts/connectors.md
// - https://docs.fly.io/sprites/api/connectors/list-connectors.md
// El gateway identifica al Sprite por su identidad de Fly.io: nunca se envía
// Authorization. Ningún mensaje ni reporte incluye credenciales.

import { SpriteRebuildError, isSpriteRebuildError } from './errors.ts';
import type { SpriteRebuildErrorCode } from './errors.ts';
import type {
  ConnectorProbeResult,
  ConnectorRef,
  HttpRequest,
  HttpTransport,
  ProbeCheck,
  ProbeDeps,
  ProbeOptions,
  ProbeReport,
  ProbeTarget,
} from './types.ts';
import { GATEWAY_LIST_URL, readJson, resolveRemoteEndpoint } from './transport.ts';

type CheckError = { readonly code: SpriteRebuildErrorCode; readonly message: string };

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SpriteRebuildError('api_error', `${label} inválido`);
  }
  return value as Record<string, unknown>;
}

// El endpoint /v1/gateway/list no está en el OpenAPI público: devuelve las
// listas `connections`/`providers` y variantes, con `gateway_base_url` y
// `connection_id`. Los proveedores solo disponibles (`setup_url`) no tienen
// conexión y no deben contarse como conectores vivos.
const LIST_KEYS = ['connections', 'providers', 'available_providers', 'connectors'] as const;

function gatewayRef(value: unknown): { provider: string; connectionId: string } | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  const segments = parsed.pathname.split('/').filter((segment) => segment !== '');
  const position = segments.indexOf('gateway');
  const provider = position >= 0 ? segments[position + 1] : undefined;
  const connectionId = position >= 0 ? segments[position + 2] : undefined;
  if (provider === undefined || provider === '' || connectionId === undefined || connectionId === '') return null;
  return { provider, connectionId };
}

function textField(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function validateConnectorList(value: unknown): readonly ConnectorRef[] {
  const record = asRecord(value, 'lista de conectores');
  const keys = LIST_KEYS.filter((key) => Object.hasOwn(record, key));
  if (keys.length === 0) {
    throw new SpriteRebuildError('api_error', 'respuesta de /v1/gateway/list sin listas de conectores conocidas');
  }
  const out: ConnectorRef[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const list = record[key];
    if (!Array.isArray(list)) {
      throw new SpriteRebuildError('api_error', `la clave ${key} no es una lista`);
    }
    for (const item of list) {
      const entry = asRecord(item, 'conector');
      const fromUrl = gatewayRef(entry['gateway_base_url'] ?? entry['gatewayBaseUrl']);
      const provider = textField(entry, ['provider', 'provider_key', 'name']) ?? fromUrl?.provider;
      if (provider === undefined) {
        throw new SpriteRebuildError('api_error', 'conector sin proveedor identificable');
      }
      const connectionId = textField(entry, ['connection_id', 'connectionId', 'id']) ?? fromUrl?.connectionId;
      if (connectionId === undefined) continue;
      const identity = `${provider}/${connectionId}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      out.push({ provider, connectionId });
    }
  }
  return out;
}

export async function discoverConnectors(transport: HttpTransport): Promise<readonly ConnectorRef[]> {
  return await readJson(
    transport,
    { method: 'GET', url: GATEWAY_LIST_URL, headers: {} },
    validateConnectorList,
  );
}

function expectedFor(kind: ProbeCheck['kind']): string {
  return kind === 'innocuous' ? '2xx' : '403';
}

function toCheckError(cause: unknown): CheckError {
  if (isSpriteRebuildError(cause)) return { code: cause.code, message: cause.message };
  return { code: 'transport_failed', message: 'fallo inesperado al sondear el conector' };
}

async function runCheck(
  kind: ProbeCheck['kind'],
  target: ProbeTarget,
  path: string,
  transport: HttpTransport,
): Promise<{ check: ProbeCheck; error: CheckError | null }> {
  const expected = expectedFor(kind);
  try {
    const endpoint = resolveRemoteEndpoint(
      { kind: 'gateway', provider: target.provider, connectionId: target.connectionId },
      path,
    );
    const method = target.method ?? 'GET';
    const request: HttpRequest = {
      method, url: endpoint.url, headers: endpoint.headers,
      ...(target.body === undefined ? {} : { body: target.body }),
      ...(target.timeoutMs === undefined ? {} : { timeoutMs: target.timeoutMs }),
    };
    const response = await transport(request);
    const ok = kind === 'innocuous'
      ? response.status >= 200 && response.status < 300
      : response.status === 403;
    return { check: { kind, status: response.status, ok, expected }, error: null };
  } catch (cause) {
    return { check: { kind, status: null, ok: false, expected }, error: toCheckError(cause) };
  }
}

async function probeTarget(target: ProbeTarget, transport: HttpTransport): Promise<ConnectorProbeResult> {
  const innocuous = await runCheck('innocuous', target, target.innocuousPath, transport);
  const forbidden = await runCheck('forbidden', target, target.forbiddenPath, transport);
  const error = innocuous.error ?? forbidden.error ?? undefined;
  return {
    provider: target.provider,
    connectionId: target.connectionId,
    innocuous: innocuous.check,
    forbidden: forbidden.check,
    ok: innocuous.check.ok && forbidden.check.ok && error === undefined,
    ...(error === undefined ? {} : { error }),
  };
}

export async function probeConnectors(options: ProbeOptions, deps: ProbeDeps): Promise<ProbeReport> {
  const connectors: ConnectorProbeResult[] = [];
  for (const target of options.targets) connectors.push(await probeTarget(target, deps.transport));
  const passed = connectors.filter((connector) => connector.ok).length;
  const report: ProbeReport = {
    version: 1,
    generatedAt: (deps.now?.() ?? new Date()).toISOString(),
    summary: { total: connectors.length, passed, failed: connectors.length - passed },
    connectors,
  };
  try {
    await deps.sink.write(options.reportName ?? 'connector-probe.json', `${JSON.stringify(report, null, 2)}\n`);
  } catch (cause) {
    throw new SpriteRebuildError('report_failed', 'no se pudo escribir el reporte de conectores', { cause });
  }
  return report;
}
