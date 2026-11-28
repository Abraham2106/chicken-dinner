// API pública de @chicken-dinner/checkpoints.
// Controles: CLI `sprite` / `sprite-env` y gateway HTTP de Sprites.
// Servicio: create con comentario, list, diff unificado sin restaurar, restore
// con confirmación explícita y bitácora con razón.
// Los dobles en "@chicken-dinner/checkpoints/testing".

export {
  CHECKPOINT_ERROR_CODES,
  CheckpointError,
  isCheckpointError,
  assertValidCheckpointId,
  isValidCheckpointId,
  checkpointPath,
  CHECKPOINTS_ROOT,
  type CheckpointControl,
  type CheckpointInfo,
  type CheckpointManager,
  type CheckpointErrorCode,
  type Command,
  type CommandExecutor,
  type CommandResult,
  type CreateInput,
  type CreateCheckpointInput,
  type DiffCheckpointInput,
  type DiffHunk,
  type DiffLine,
  type DiffOptions,
  type FileStore,
  type LedgerAction,
  type LedgerEntry,
  type ListOptions,
  type RestoreCheckpointInput,
  type RestoreConfirmation,
  type RestoreResult,
  type UnifiedDiff,
} from './port.ts';

export { createCheckpointManager, DEFAULT_LEDGER_PATH, type ManagerOptions } from './core.ts';
export { computeUnifiedDiff, hunkHeader, splitLines, editScript, type ComputeUnifiedDiffInput, type SplitLines } from './diff.ts';
export { createLocalFileStore } from './file-store.ts';

export {
  createCliControl,
  createProcessCommandExecutor,
  parseCheckpointList,
  type CliControlOptions,
  type CliMode,
  type ProcessExecutorOptions,
} from './cli.ts';

export {
  createGatewayControl,
  fetchTransport,
  gatewayUrl,
  parseCreateResponse,
  parseCheckpointResponse,
  SPRITES_GATEWAY_BASE,
  type GatewayControlOptions,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from './gateway.ts';
