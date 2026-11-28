// Fakes y utilidades de prueba de @chicken-dinner/sprite-runtime.
// Exportado como "@chicken-dinner/sprite-runtime/testing". No hay I/O real:
// reloj manual, ejecutor falso, servidor Tasks falso y transporte HTTP falso.

import type { ClockSource } from './clock.ts';
import { RuntimeError } from './errors.ts';
import type { ExecRequest, ExecResult, Executor } from './transport.ts';
import type { RawHttpRequest, RawHttpRequester, RawHttpResponse, SocketMethod, SocketRequest, SocketTransport } from './socket.ts';
import type { ProgressMark, ProgressStore } from './steps.ts';
import type { Scheduler } from './tasks.ts';

export class ManualClockSource implements ClockSource {
  wallMsValue: number;
  monotonicNsValue: bigint;
  bootIdValue: string;
  pid1StartValue: bigint;
  private rebootCount = 0;

  constructor(startMs = 1_700_000_000_000) {
    this.wallMsValue = startMs;
    // Un proceso que ya tomó una muestra lleva tiempo arriba: arrancar en 0
    // haría invisible el reinicio del monotónico (vuelve a 0 tras un cold boot).
    this.monotonicNsValue = 1_000_000_000n;
    this.bootIdValue = 'boot-0';
    this.pid1StartValue = 100n;
  }

  wallMs(): number {
    return this.wallMsValue;
  }

  monotonicNs(): bigint {
    return this.monotonicNsValue;
  }

  bootId(): string {
    return this.bootIdValue;
  }

  pid1StartTicks(): bigint {
    return this.pid1StartValue;
  }

  advanceBoth(ms: number): void {
    if (!Number.isInteger(ms) || ms < 0) throw new RuntimeError('invalid_argument', 'ms debe ser entero >= 0');
    this.wallMsValue += ms;
    this.monotonicNsValue += BigInt(ms) * 1_000_000n;
  }

  // El proceso estuvo congelado: avanza el reloj de pared, no el monotónico.
  sleep(ms: number): void {
    if (!Number.isInteger(ms) || ms < 0) throw new RuntimeError('invalid_argument', 'ms debe ser entero >= 0');
    this.wallMsValue += ms;
  }

  // Reinicio del container (boot_id y PID 1 nuevos; el monotónico vuelve a cero).
  reboot(): void {
    this.rebootCount += 1;
    this.wallMsValue += 1_000;
    this.monotonicNsValue = 0n;
    this.bootIdValue = `boot-${this.rebootCount}`;
    this.pid1StartValue += 1n;
  }
}

export function createManualClockSource(startMs?: number): ManualClockSource {
  return new ManualClockSource(startMs);
}

interface ManualInterval {
  readonly callback: () => void;
  readonly intervalMs: number;
  disposed: boolean;
}

export class ManualScheduler implements Scheduler {
  private readonly intervals: ManualInterval[] = [];

  setInterval(callback: () => void, ms: number): { dispose(): void } {
    const entry: ManualInterval = { callback, intervalMs: ms, disposed: false };
    this.intervals.push(entry);
    return {
      dispose: () => {
        entry.disposed = true;
      },
    };
  }

  get activeCount(): number {
    return this.intervals.filter((entry) => !entry.disposed).length;
  }

  get intervalsMs(): readonly number[] {
    return this.intervals.filter((entry) => !entry.disposed).map((entry) => entry.intervalMs);
  }

  // Ejecuta una vez cada intervalo activo, como si hubiera pasado su periodo.
  tick(): void {
    for (const entry of [...this.intervals]) {
      if (!entry.disposed) entry.callback();
    }
  }
}

export interface FakeExecutor {
  readonly executor: Executor;
  readonly calls: ExecRequest[];
}

export function createFakeExecutor(
  handler: (request: ExecRequest) => ExecResult | Promise<ExecResult> = () => ({ stdout: '', stderr: '', exitCode: 0 }),
): FakeExecutor {
  const calls: ExecRequest[] = [];
  const executor: Executor = async (request: ExecRequest): Promise<ExecResult> => {
    calls.push(request);
    return handler(request);
  };
  return { executor, calls };
}

export interface FakeRequester {
  readonly requester: RawHttpRequester;
  readonly requests: RawHttpRequest[];
}

export function createRecordingRequester(
  respond: (request: RawHttpRequest) => RawHttpResponse | Promise<RawHttpResponse> = () => ({ status: 200, body: '' }),
): FakeRequester {
  const requests: RawHttpRequest[] = [];
  const requester: RawHttpRequester = async (request: RawHttpRequest): Promise<RawHttpResponse> => {
    requests.push(request);
    return respond(request);
  };
  return { requester, requests };
}

interface FakeTask {
  startedMs: number;
  expiresMs: number;
}

export interface FakeTasksServer {
  readonly transport: SocketTransport;
  readonly calls: SocketRequest[];
  readonly nowMs: () => number;
  failNext(status: number): void;
  snapshot(): { name: string; started_at: string; expires_at: string }[];
}

function objectOrNull(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

// Servidor Tasks falso con la semántica documentada de /v1/tasks.
// Referencia: https://docs.fly.io/sprites/keeping-sprites-running.md
export function createFakeTasksServer(options: { nowMs?: () => number } = {}): FakeTasksServer {
  const nowMs = options.nowMs ?? (() => Date.now());
  const tasks = new Map<string, FakeTask>();
  const calls: SocketRequest[] = [];
  const forced: number[] = [];

  const render = (name: string, task: FakeTask): { name: string; started_at: string; expires_at: string } => ({
    name,
    started_at: new Date(task.startedMs).toISOString(),
    expires_at: new Date(task.expiresMs).toISOString(),
  });
  const secondsOf = (value: unknown): number => {
    const raw = typeof value === 'number' ? value : typeof value === 'string' ? /^(\d+)/.exec(value)?.[1] ?? '0' : '0';
    return Number(raw);
  };

  const transport: SocketTransport = async (request: SocketRequest) => {
    calls.push(request);
    const injected = forced.shift();
    if (injected !== undefined) return { status: injected, body: JSON.stringify({ error: 'forced' }) };
    const path = request.path;
    const parts = path.split('?')[0]?.split('/').filter((part) => part.length > 0) ?? [];
    const name = parts[2] !== undefined ? decodeURIComponent(parts[2]) : '';
    if (request.method === 'GET' && path === '/v1/tasks') {
      return { status: 200, body: JSON.stringify({ tasks: [...tasks.entries()].map(([key, task]) => render(key, task)) }) };
    }
    if (request.method === 'POST' && path === '/v1/tasks') {
      const body = objectOrNull(request.body);
      const taskName = typeof body?.['name'] === 'string' ? body['name'] : '';
      if (taskName.length === 0) return { status: 400, body: JSON.stringify({ error: 'missing name' }) };
      if (tasks.has(taskName)) return { status: 409, body: JSON.stringify({ error: 'exists' }) };
      const seconds = secondsOf(body?.['expire']);
      const at = nowMs();
      const task: FakeTask = { startedMs: at, expiresMs: at + seconds * 1_000 };
      tasks.set(taskName, task);
      return { status: 201, body: JSON.stringify(render(taskName, task)) };
    }
    if (parts[1] === 'tasks' && name.length > 0) {
      if (request.method === 'GET') {
        const task = tasks.get(name);
        return task === undefined
          ? { status: 404, body: JSON.stringify({ error: 'missing' }) }
          : { status: 200, body: JSON.stringify(render(name, task)) };
      }
      if (request.method === 'PUT') {
        const seconds = secondsOf(objectOrNull(request.body)?.['expire']);
        const at = nowMs();
        const previous = tasks.get(name);
        const task: FakeTask = { startedMs: previous?.startedMs ?? at, expiresMs: at + seconds * 1_000 };
        tasks.set(name, task);
        return { status: 200, body: JSON.stringify(render(name, task)) };
      }
      if (request.method === 'DELETE') {
        if (!tasks.delete(name)) return { status: 404, body: JSON.stringify({ error: 'missing' }) };
        return { status: 204, body: '' };
      }
    }
    return { status: 404, body: JSON.stringify({ error: 'unknown route' }) };
  };

  return {
    transport,
    calls,
    nowMs,
    failNext: (status: number) => forced.push(status),
    snapshot: () => [...tasks.entries()].map(([key, task]) => render(key, task)),
  };
}

export class MemoryProgressStore implements ProgressStore {
  private readonly marks = new Map<string, ProgressMark>();

  seed(mark: ProgressMark): void {
    this.marks.set(mark.jobId, { ...mark, completed: [...mark.completed] });
  }

  get size(): number {
    return this.marks.size;
  }

  async load(jobId: string): Promise<ProgressMark | null> {
    const mark = this.marks.get(jobId);
    return mark === undefined ? null : { ...mark, completed: [...mark.completed] };
  }

  async save(mark: ProgressMark): Promise<void> {
    this.marks.set(mark.jobId, { ...mark, completed: [...mark.completed] });
  }

  async clear(jobId: string): Promise<void> {
    this.marks.delete(jobId);
  }
}

export function newMark(jobId: string, completed: readonly string[] = [], updatedAtMs = 1_700_000_000_000): ProgressMark {
  return { version: 1, jobId, completed: [...completed], updatedAtMs, lastBootId: 'boot-0' };
}

export type { SocketMethod };
