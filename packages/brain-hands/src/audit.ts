// Bitácora de ejecución. Todo lo que se emite es seguro por construcción:
// nunca el código del modelo, la salida del proceso ni los valores de env.
// Solo longitudes, hashes, códigos de salida y tiempos.

import type { CodeArtifact } from './code.ts';
import type { ExecResult } from './port.ts';
import type { DetailValue } from './errors.ts';

export const AUDIT_EVENT_TYPES = [
  'hands_created',
  'hands_executed',
  'hands_destroyed',
  'hands_failed',
  'hands_teardown_failed',
  'home_ensured',
  'home_written',
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

export interface AuditEvent {
  readonly type: AuditEventType;
  readonly atMs: number;
  readonly runId?: string;
  readonly machineId?: string;
  readonly details: Readonly<Record<string, DetailValue>>;
}

export interface AuditSink {
  emit(event: AuditEvent): void;
}

export function safeCodeDetails(artifact: CodeArtifact): Record<string, DetailValue> {
  return {
    language: artifact.language,
    filename: artifact.filename,
    sourceBytes: artifact.bytes,
    sourceSha256: artifact.sha256,
  };
}

export function safeExecDetails(result: ExecResult): Record<string, DetailValue> {
  return {
    exitCode: result.exitCode,
    stdoutBytes: Buffer.byteLength(result.stdout, 'utf8'),
    stderrBytes: Buffer.byteLength(result.stderr, 'utf8'),
    durationMs: result.durationMs,
  };
}

export interface SafeEnvironmentDetails {
  readonly envCount: number;
}

// Se registran solo cuántas variables se pasaron: ni nombres ni valores.
export function safeEnvDetails(env?: Readonly<Record<string, string>>): SafeEnvironmentDetails {
  return { envCount: env === undefined ? 0 : Object.keys(env).length };
}

export function createMemoryAuditSink(): { sink: AuditSink; events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return {
    sink: { emit: (event) => { events.push(event); } },
    events,
  };
}
