// Las manos: Sprite desechable que ejecuta exactamente el código que escribió
// el modelo y se destruye al terminar, incluso si el código falla o el reloj
// dice que expiró. Es el patrón "happy to set on fire" de Fly: un worker con
// TTL que nunca se convierte en casa.
// Referencia: https://docs.fly.io/sprites/ (código no confiable aislado en VM)
// y https://docs.fly.io/sprites/cli/commands.md (`sprite create` / `sprite destroy`).

import { randomUUID } from 'node:crypto';
import { systemClock, type Clock } from './clock.ts';
import { safeCodeDetails, safeEnvDetails, safeExecDetails, type AuditSink } from './audit.ts';
import { artifactDirectory, isCodeArtifact, prepareCode, validateCodeArtifact, type CodeArtifact, type CodeInput } from './code.ts';
import { BrainHandsError, isBrainHandsError } from './errors.ts';
import { MAX_EXEC_TIMEOUT_MS, MAX_TTL_MS, MIN_TTL_MS, type ExecResult, type Machine, type MachineCreateSpec, type MachineProvider } from './port.ts';

export const DEFAULT_TTL_MS = 300_000;
export const DEFAULT_EXEC_TIMEOUT_MS = 120_000;

const MACHINE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_ENV_COUNT = 64;
const MAX_ENV_BYTES = 8 * 1024;

export interface WithHandsOptions {
  readonly provider: MachineProvider;
  readonly clock?: Clock;
  readonly audit?: AuditSink;
  readonly spec: MachineCreateSpec;
  readonly runId?: string;
}

export interface HandsSession<T> {
  readonly value: T;
  readonly machine: Machine;
  readonly destroyedAtMs: number;
}

export interface HandsOptions {
  readonly provider: MachineProvider;
  readonly clock?: Clock;
  readonly audit?: AuditSink;
  readonly defaultTtlMs?: number;
  readonly defaultTimeoutMs?: number;
  readonly workspaceDir?: string;
  readonly idFactory?: () => string;
}

export interface HandsRequest {
  readonly code: CodeInput | CodeArtifact;
  readonly ttlMs?: number;
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string>>;
}

export interface HandsResult {
  readonly runId: string;
  readonly machineId: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly destroyedAtMs: number;
  readonly sourceSha256: string;
}

function validateRange(value: number, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BrainHandsError('invalid_argument', `${label} fuera de rango`, { details: { min, max } });
  }
  return value;
}

function validateEnv(env: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> | undefined {
  if (env === undefined) return undefined;
  if (typeof env !== 'object' || env === null || Array.isArray(env)) {
    throw new BrainHandsError('invalid_argument', 'env debe ser un objeto');
  }
  const entries = Object.entries(env);
  if (entries.length > MAX_ENV_COUNT) throw new BrainHandsError('invalid_argument', 'demasiadas variables de entorno');
  let bytes = 0;
  for (const [key, value] of entries) {
    if (!ENV_KEY_PATTERN.test(key) || typeof value !== 'string') {
      throw new BrainHandsError('invalid_argument', 'variable de entorno no válida');
    }
    bytes += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
  }
  if (bytes > MAX_ENV_BYTES) throw new BrainHandsError('invalid_argument', 'env excede el tamaño máximo');
  return { ...env };
}

function teardownFailure(primary: unknown, teardownError: unknown, runId: string, machineId: string): BrainHandsError {
  const errors: unknown[] = [];
  if (primary !== undefined) errors.push(primary);
  errors.push(teardownError);
  const primaryCode = isBrainHandsError(primary) ? primary.code : 'unknown';
  return new BrainHandsError(
    'teardown_failed',
    'no se pudo destruir el Sprite desechable',
    {
      cause: new AggregateError(errors, 'fallos durante la sesión de manos'),
      details: { hadWorkError: primary !== undefined, primaryCode, runId, machineId },
    },
  );
}

// Contrato de teardown: create -> work -> destroy, con destrucción intentada
// siempre. Si trabajo y destrucción fallan, se informa de ambos en la causa.
export async function withHands<T>(options: WithHandsOptions, work: (machine: Machine) => Promise<T>): Promise<HandsSession<T>> {
  if (typeof options !== 'object' || options === null) {
    throw new BrainHandsError('invalid_argument', 'opciones de withHands no válidas');
  }
  if (options.spec?.role !== 'hands') {
    throw new BrainHandsError('invalid_argument', 'withHands solo acepta máquinas desechables');
  }
  const clock = options.clock ?? systemClock;
  const runId = options.runId ?? 'run';
  const machine = await options.provider.create(options.spec);

  let primary: unknown;
  let value: T | undefined;
  try {
    value = await work(machine);
  } catch (error) {
    primary = error;
  }

  let teardownError: unknown;
  try {
    await options.provider.destroy(machine.id);
  } catch (error) {
    teardownError = error;
  }
  const destroyedAtMs = clock.nowMs();

  options.audit?.emit({
    type: teardownError === undefined ? 'hands_destroyed' : 'hands_teardown_failed',
    atMs: destroyedAtMs,
    runId,
    machineId: machine.id,
    details: {
      hadWorkError: primary !== undefined,
      hadTeardownError: teardownError !== undefined,
    },
  });

  if (teardownError !== undefined) throw teardownFailure(primary, teardownError, runId, machine.id);
  if (primary !== undefined) throw primary;
  return { value: value as T, machine: { ...machine }, destroyedAtMs };
}

export class HandsRunner {
  private readonly provider: MachineProvider;
  private readonly clock: Clock;
  private readonly audit?: AuditSink;
  private readonly defaultTtlMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly workspaceDir: string;
  private readonly idFactory: () => string;

  constructor(options: HandsOptions) {
    this.provider = options.provider;
    this.clock = options.clock ?? systemClock;
    this.audit = options.audit;
    this.defaultTtlMs = validateRange(
      options.defaultTtlMs ?? DEFAULT_TTL_MS, MIN_TTL_MS, MAX_TTL_MS, 'ttlMs por defecto',
    );
    this.defaultTimeoutMs = validateRange(
      options.defaultTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS, 1, MAX_EXEC_TIMEOUT_MS, 'timeoutMs por defecto',
    );
    this.workspaceDir = options.workspaceDir ?? '/workspace';
    this.idFactory = options.idFactory ?? (() => randomUUID());
  }

  async run(request: HandsRequest): Promise<HandsResult> {
    if (typeof request !== 'object' || request === null) {
      throw new BrainHandsError('invalid_argument', 'request de manos no válido');
    }
    const artifact: CodeArtifact = isCodeArtifact(request.code)
      ? validateCodeArtifact(request.code)
      : prepareCode(request.code, { baseDir: this.workspaceDir });
    const ttlMs = validateRange(request.ttlMs ?? this.defaultTtlMs, MIN_TTL_MS, MAX_TTL_MS, 'ttlMs');
    const timeoutMs = validateRange(request.timeoutMs ?? this.defaultTimeoutMs, 1, MAX_EXEC_TIMEOUT_MS, 'timeoutMs');
    const env = validateEnv(request.env);
    const runId = this.idFactory();
    if (typeof runId !== 'string' || runId.length === 0) {
      throw new BrainHandsError('invalid_argument', 'idFactory debe devolver texto no vacío');
    }
    const suffix = runId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
    const name = `hands-${suffix}`;
    if (!MACHINE_NAME_PATTERN.test(name)) {
      throw new BrainHandsError('invalid_argument', 'id de corrida no produce un nombre válido');
    }

    const spec: MachineCreateSpec = { name, role: 'hands', ttlMs };
    this.audit?.emit({
      type: 'hands_created',
      atMs: this.clock.nowMs(),
      runId,
      details: { ...safeCodeDetails(artifact), ...safeEnvDetails(env), ttlMs },
    });

    const session = await withHands(
      { provider: this.provider, clock: this.clock, audit: this.audit, spec, runId },
      async (machine) => {
        const expiresAt = machine.expiresAtMs;
        if (expiresAt === null) throw new BrainHandsError('state_corrupt', 'una mano no tiene TTL');
        if (this.clock.nowMs() >= expiresAt) {
          throw new BrainHandsError('expired', 'la mano venció antes de ejecutar', {
            details: { expiresAtMs: expiresAt, nowMs: this.clock.nowMs() },
          });
        }
        await this.provider.writeFiles(machine.id, [{ path: artifact.path, content: artifact.source }]);
        let result: ExecResult;
        try {
          result = await this.provider.exec(machine.id, {
            argv: artifact.argv,
            cwd: artifactDirectory(artifact),
            timeoutMs,
            env,
          });
        } catch (error) {
          this.audit?.emit({
            type: 'hands_failed',
            atMs: this.clock.nowMs(),
            runId,
            machineId: machine.id,
            details: {
              ...safeCodeDetails(artifact),
              ...safeEnvDetails(env),
              errorCode: isBrainHandsError(error) ? error.code : 'unknown',
            },
          });
          throw error;
        }
        this.audit?.emit({
          type: 'hands_executed',
          atMs: this.clock.nowMs(),
          runId,
          machineId: machine.id,
          details: { ...safeCodeDetails(artifact), ...safeExecDetails(result), ...safeEnvDetails(env) },
        });
        if (result.exitCode !== 0) {
          throw new BrainHandsError('exec_failed', 'el código del modelo terminó con error', {
            details: { exitCode: result.exitCode, ...safeCodeDetails(artifact), ...safeEnvDetails(env) },
          });
        }
        return result;
      },
    );

    return {
      runId,
      machineId: session.machine.id,
      exitCode: session.value.exitCode,
      stdout: session.value.stdout,
      stderr: session.value.stderr,
      durationMs: session.value.durationMs,
      destroyedAtMs: session.destroyedAtMs,
      sourceSha256: artifact.sha256,
    };
  }
}
