// Pasos cortos e idempotentes con marca de avance para retomar después de un
// despertar o de un crash. Referencias:
// https://docs.fly.io/sprites/concepts/lifecycle.md (el disco persiste, la memoria no)
// https://docs.fly.io/sprites/concepts/services.md (un service vuelve tras cold boot)
// Cada paso debe ser idempotente: la marca se escribe solo tras éxito, y en un
// reinicio se omiten los pasos ya marcados. Ninguna familia de pasos se finge
// completada con una lista vacía: un formato inválido lanza checkpoint_corrupt.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { systemClockSource, type ClockSource } from './clock.ts';
import { RuntimeError } from './errors.ts';
import type { WakeGate } from './wake.ts';

export const PROGRESS_VERSION = 1;
const JOB_ID_PATTERN = /^[A-Za-z0-9_.-]+$/;

export interface ProgressMark {
  readonly version: 1;
  readonly jobId: string;
  readonly completed: readonly string[];
  readonly updatedAtMs: number;
  readonly lastBootId: string;
}

export interface ProgressStore {
  load(jobId: string): Promise<ProgressMark | null>;
  save(mark: ProgressMark): Promise<void>;
  clear(jobId: string): Promise<void>;
}

function assertJobId(jobId: string): void {
  if (!JOB_ID_PATTERN.test(jobId)) throw new RuntimeError('invalid_argument', 'jobId inválido para la marca');
}

export function validateProgressMark(value: unknown, jobId: string): ProgressMark {
  if (typeof value !== 'object' || value === null) throw new RuntimeError('checkpoint_corrupt', 'marca no es objeto');
  const record = value as Record<string, unknown>;
  if (record['version'] !== PROGRESS_VERSION) throw new RuntimeError('checkpoint_corrupt', 'versión de marca desconocida');
  if (record['jobId'] !== jobId) throw new RuntimeError('checkpoint_corrupt', 'la marca pertenece a otro trabajo');
  const completed = record['completed'];
  if (!Array.isArray(completed) || completed.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new RuntimeError('checkpoint_corrupt', 'marca con pasos completados inválidos');
  }
  if (typeof record['updatedAtMs'] !== 'number' || !Number.isFinite(record['updatedAtMs'])) {
    throw new RuntimeError('checkpoint_corrupt', 'marca sin updatedAtMs válido');
  }
  if (typeof record['lastBootId'] !== 'string') {
    throw new RuntimeError('checkpoint_corrupt', 'marca sin lastBootId');
  }
  return {
    version: PROGRESS_VERSION,
    jobId,
    completed: completed as string[],
    updatedAtMs: record['updatedAtMs'],
    lastBootId: record['lastBootId'],
  };
}

export interface FileProgressStoreOptions {
  readonly baseDir: string;
}

export class FileProgressStore implements ProgressStore {
  readonly baseDir: string;

  constructor(options: FileProgressStoreOptions) {
    if (options.baseDir.length === 0) throw new RuntimeError('invalid_argument', 'baseDir no puede estar vacío');
    this.baseDir = options.baseDir;
  }

  private pathFor(jobId: string): string {
    assertJobId(jobId);
    return join(this.baseDir, `${jobId}.json`);
  }

  async load(jobId: string): Promise<ProgressMark | null> {
    let text: string;
    try {
      text = await readFile(this.pathFor(jobId), 'utf8');
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'ENOENT') return null;
      throw new RuntimeError('io_failed', 'no se pudo leer la marca de avance', { cause: error });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (cause) {
      throw new RuntimeError('checkpoint_corrupt', 'marca de avance no es JSON válido', { cause });
    }
    return validateProgressMark(parsed, jobId);
  }

  async save(mark: ProgressMark): Promise<void> {
    const validated = validateProgressMark(mark, mark.jobId);
    const destination = this.pathFor(validated.jobId);
    const temporary = `${destination}.tmp-${process.pid}-${Date.now()}`;
    try {
      await mkdir(this.baseDir, { recursive: true });
      await writeFile(temporary, JSON.stringify(validated), 'utf8');
      await rename(temporary, destination);
    } catch (error) {
      throw new RuntimeError('io_failed', 'no se pudo escribir la marca de avance', { cause: error });
    }
  }

  async clear(jobId: string): Promise<void> {
    try {
      await rm(this.pathFor(jobId), { force: true });
    } catch (error) {
      throw new RuntimeError('io_failed', 'no se pudo borrar la marca de avance', { cause: error });
    }
  }
}

export interface StepContext {
  readonly jobId: string;
  readonly mark: ProgressMark;
  readonly signal?: AbortSignal;
}

export interface Step<T = unknown> {
  readonly id: string;
  readonly label: string;
  run(context: StepContext): Promise<T> | T;
}

export interface StepReport {
  readonly jobId: string;
  readonly executed: readonly string[];
  readonly skipped: readonly string[];
  readonly results: Readonly<Record<string, unknown>>;
  readonly complete: boolean;
}

export interface StepRunnerOptions {
  readonly jobId: string;
  readonly steps: readonly Step[];
  readonly store: ProgressStore;
  readonly gate?: WakeGate;
  readonly clock?: ClockSource;
  readonly signal?: AbortSignal;
  readonly onProgress?: (mark: ProgressMark) => void;
}

export class StepRunner {
  readonly jobId: string;
  readonly steps: readonly Step[];
  readonly store: ProgressStore;
  readonly gate: WakeGate | undefined;
  readonly clock: ClockSource;
  readonly signal: AbortSignal | undefined;
  readonly onProgress: ((mark: ProgressMark) => void) | undefined;

  constructor(options: StepRunnerOptions) {
    assertJobId(options.jobId);
    if (options.steps.length === 0) throw new RuntimeError('invalid_argument', 'el trabajo necesita al menos un paso');
    const seen = new Set<string>();
    for (const step of options.steps) {
      if (step.id.length === 0 || step.label.length === 0) {
        throw new RuntimeError('invalid_argument', 'paso sin id o etiqueta');
      }
      if (seen.has(step.id)) throw new RuntimeError('invalid_argument', `paso duplicado: ${step.id}`);
      seen.add(step.id);
    }
    this.jobId = options.jobId;
    this.steps = options.steps;
    this.store = options.store;
    this.gate = options.gate;
    this.clock = options.clock ?? systemClockSource;
    this.signal = options.signal;
    this.onProgress = options.onProgress;
  }

  async run(): Promise<StepReport> {
    const stored = await this.store.load(this.jobId);
    const initial: ProgressMark = stored ?? {
      version: PROGRESS_VERSION,
      jobId: this.jobId,
      completed: [],
      updatedAtMs: this.clock.wallMs(),
      lastBootId: this.clock.bootId(),
    };
    const mark = validateProgressMark(initial, this.jobId);
    const completed = [...mark.completed];
    const executed: string[] = [];
    const skipped: string[] = [];
    const results: Record<string, unknown> = {};
    for (const step of this.steps) {
      if (this.signal?.aborted) throw new RuntimeError('closed', 'ejecución cancelada');
      if (completed.includes(step.id)) {
        skipped.push(step.id);
        continue;
      }
      if (this.gate !== undefined) this.gate.requireClear();
      let value: unknown;
      try {
        value = await step.run({ jobId: this.jobId, mark: { ...mark, completed: [...completed] }, signal: this.signal });
      } catch (error) {
        throw new RuntimeError('step_failed', `el paso "${step.id}" falló`, {
          cause: error,
          details: { stepId: step.id, label: step.label },
        });
      }
      completed.push(step.id);
      const updated: ProgressMark = {
        version: PROGRESS_VERSION,
        jobId: this.jobId,
        completed: [...completed],
        updatedAtMs: this.clock.wallMs(),
        lastBootId: this.clock.bootId(),
      };
      await this.store.save(updated);
      if (this.onProgress !== undefined) this.onProgress(updated);
      executed.push(step.id);
      results[step.id] = value;
    }
    return { jobId: this.jobId, executed, skipped, results, complete: true };
  }

  async reset(): Promise<void> {
    await this.store.clear(this.jobId);
  }
}
