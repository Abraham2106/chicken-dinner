// Puerto de @chicken-dinner/checkpoints: tipos, errores tipados y contratos.
// Documentación oficial de checkpoints: https://docs.fly.io/sprites/concepts/checkpoints
// Referencia de CLI: https://docs.fly.io/sprites/cli/commands.md#checkpoints
// Solo tipos y lógica pura; sin I/O.

export const CHECKPOINT_ERROR_CODES = [
  'invalid',
  'not_found',
  'confirmation_required',
  'io',
  'transport',
  'auth',
  'parse',
  'unexpected_output',
  'binary',
  'too_large',
  'corrupt',
] as const;

export type CheckpointErrorCode = (typeof CHECKPOINT_ERROR_CODES)[number];

export interface CheckpointErrorOptions {
  cause?: unknown;
  status?: number;
}

// Un fallo nunca se disfraza de "no" ni de lista vacía: siempre se lanza.
export class CheckpointError extends Error {
  readonly code: CheckpointErrorCode;
  readonly status: number | null;

  constructor(code: CheckpointErrorCode, message: string, options: CheckpointErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'CheckpointError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isCheckpointError(error: unknown, code?: CheckpointErrorCode): error is CheckpointError {
  return error instanceof CheckpointError && (code === undefined || error.code === code);
}

// Raíz de solo lectura donde el Sprite monta los checkpoints recientes.
export const CHECKPOINTS_ROOT = '/.sprite/checkpoints';

const ID_PATTERN = /^(?:v\d+|auto-[A-Za-z0-9_.-]+)$/;

export function isValidCheckpointId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export function assertValidCheckpointId(id: string): void {
  if (!isValidCheckpointId(id)) {
    throw new CheckpointError('invalid', `id de checkpoint inválido: ${JSON.stringify(id)}`);
  }
}

// Construye /.sprite/checkpoints/vN/<ruta> y rechaza traversal. La ruta debe
// ser absoluta dentro del Sprite, igual que en el ejemplo de la documentación.
export function checkpointPath(id: string, path: string): string {
  assertValidCheckpointId(id);
  if (typeof path !== 'string' || path === '' || !path.startsWith('/')) {
    throw new CheckpointError('invalid', 'la ruta debe ser absoluta dentro del Sprite');
  }
  if (path.includes('\0')) throw new CheckpointError('invalid', 'la ruta contiene un byte NUL');
  for (const segment of path.split('/')) {
    if (segment === '.' || segment === '..') {
      throw new CheckpointError('invalid', 'la ruta no puede contener segmentos "." ni ".."');
    }
  }
  return `${CHECKPOINTS_ROOT}/${id}${path}`;
}

// Ejecutor de comandos inyectable. No conoce checkpoints: solo ejecuta argv.
export interface Command {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
}

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface CommandExecutor {
  readonly name: string;
  run(command: Command): Promise<CommandResult>;
}

// Sistema de archivos inyectable. En modo "desde adentro" suele ser el fs local
// del Sprite; en tests, un mapa en memoria.
export interface FileStore {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  appendText(path: string, content: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface CheckpointInfo {
  readonly id: string;
  readonly comment: string | null;
  readonly createdAt: string | null;
  readonly automatic: boolean;
  readonly raw: string;
}

export interface CreateInput {
  readonly comment: string;
}

export interface ListOptions {
  readonly includeAuto?: boolean;
}

// Control de checkpoints: lo que saben hacer la CLI y el socket de gestión.
export interface CheckpointControl {
  readonly name: string;
  create(input: CreateInput): Promise<CheckpointInfo>;
  list(options?: ListOptions): Promise<readonly CheckpointInfo[]>;
  restore(id: string): Promise<{ readonly raw: string }>;
}

export interface RestoreConfirmation {
  // Debe ser exactamente `restore <id>`: confirmación explícita y verificable.
  readonly phrase: string;
  // Quién confirma; queda en la bitácora junto con la razón.
  readonly by: string;
}

export type LedgerAction = 'create' | 'restore';

export interface LedgerEntry {
  readonly at: string;
  readonly action: LedgerAction;
  readonly id: string;
  readonly reason: string;
  readonly comment?: string;
  readonly actor?: string;
  readonly confirmation?: string;
}

export interface DiffLine {
  readonly kind: 'context' | 'add' | 'remove';
  readonly text: string;
  readonly noNewlineAtEof: boolean;
}

export interface DiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly header: string;
  readonly lines: readonly DiffLine[];
}

export interface UnifiedDiff {
  readonly oldPath: string;
  readonly newPath: string;
  readonly hunks: readonly DiffHunk[];
  readonly text: string;
}

export interface DiffOptions {
  readonly context?: number;
  readonly maxLines?: number;
}

export interface CreateCheckpointInput {
  readonly comment: string;
  readonly reason?: string;
  readonly actor?: string;
}

export interface DiffCheckpointInput extends DiffOptions {
  readonly id: string;
  readonly path: string;
}

export interface RestoreCheckpointInput {
  readonly id: string;
  readonly reason: string;
  readonly confirmation: RestoreConfirmation;
  readonly actor?: string;
  // Si se indica, se crea un checkpoint de seguridad antes de restaurar.
  readonly checkpointBefore?: { readonly comment: string };
}

export interface RestoreResult {
  readonly id: string;
  readonly raw: string;
  readonly entry: LedgerEntry;
}

export interface CheckpointManager {
  readonly name: string;
  readonly ledgerPath: string;
  create(input: CreateCheckpointInput): Promise<CheckpointInfo>;
  list(options?: ListOptions): Promise<readonly CheckpointInfo[]>;
  diff(input: DiffCheckpointInput): Promise<UnifiedDiff>;
  restore(input: RestoreCheckpointInput): Promise<RestoreResult>;
  ledger(): Promise<readonly LedgerEntry[]>;
}
