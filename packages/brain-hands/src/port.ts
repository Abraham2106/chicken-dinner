// Puerto propio de máquinas de @chicken-dinner/brain-hands.
// No importa otros paquetes del monorepo: la casa y las manos hablan solo
// contra este contrato, así que cualquier control plane puede implementarlo.

export const MIN_TTL_MS = 1_000;
export const MAX_TTL_MS = 3_600_000;
export const MAX_EXEC_TIMEOUT_MS = 3_600_000;

export type MachineRole = 'home' | 'hands';
export type MachineState = 'running' | 'destroyed';

export interface Machine {
  readonly id: string;
  readonly name: string;
  readonly role: MachineRole;
  readonly state: MachineState;
  readonly createdAtMs: number;
  readonly expiresAtMs: number | null;
}

export interface MachineCreateSpec {
  readonly name: string;
  readonly role: MachineRole;
  readonly ttlMs?: number;
}

export interface ExecRequest {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}

export interface FileEntry {
  readonly path: string;
  readonly content: string;
}

export interface MachineFilter {
  readonly role?: MachineRole;
  readonly name?: string;
}

export interface MachineProvider {
  // `get` lanza not_found si no existe; `list` solo devuelve [] si la consulta
  // terminó bien y no hay máquinas. Ningún error de API se disfraza de ausencia.
  create(spec: MachineCreateSpec): Promise<Machine>;
  get(id: string): Promise<Machine>;
  list(filter?: MachineFilter): Promise<readonly Machine[]>;
  exec(id: string, request: ExecRequest): Promise<ExecResult>;
  writeFiles(id: string, files: readonly FileEntry[]): Promise<void>;
  readFile(id: string, path: string): Promise<string>;
  destroy(id: string): Promise<void>;
  reapExpired(nowMs?: number): Promise<readonly string[]>;
}
