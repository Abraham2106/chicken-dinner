// Servicio de checkpoints: orquesta el control (CLI o gateway), el sistema de
// archivos y la bitácora. Aquí viven las garantías de seguridad de la API:
// comentario obligatorio al crear, confirmación explícita al restaurar y razón
// registrada en ambas operaciones.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints
// Advertencia de la docs: restore es destructivo y conviene crear checkpoint antes.

import {
  CheckpointError,
  assertValidCheckpointId,
  checkpointPath,
  type CheckpointControl,
  type CheckpointInfo,
  type CheckpointManager,
  type CreateCheckpointInput,
  type DiffCheckpointInput,
  type FileStore,
  type LedgerEntry,
  type ListOptions,
  type RestoreCheckpointInput,
  type RestoreResult,
  type UnifiedDiff,
} from './port.ts';
import { computeUnifiedDiff } from './diff.ts';

export const DEFAULT_LEDGER_PATH = './.checkpoints-bitacora.jsonl';

export interface ManagerOptions {
  readonly control: CheckpointControl;
  readonly files: FileStore;
  readonly ledgerPath?: string;
  readonly now?: () => Date;
}

function requireText(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CheckpointError('invalid', `${label} es obligatorio y no puede estar vacío`);
  }
  return value.trim();
}

function parseLedger(text: string): readonly LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (line.trim() === '') continue;
    let payload: unknown;
    try {
      payload = JSON.parse(line) as unknown;
    } catch (cause) {
      throw new CheckpointError('corrupt', `bitácora corrupta en la línea ${index + 1}`, { cause });
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new CheckpointError('corrupt', `entrada de bitácora inválida en la línea ${index + 1}`);
    }
    const record = payload as Record<string, unknown>;
    if ((record.action !== 'create' && record.action !== 'restore')
      || typeof record.id !== 'string'
      || typeof record.reason !== 'string'
      || typeof record.at !== 'string') {
      throw new CheckpointError('corrupt', `entrada de bitácora incompleta en la línea ${index + 1}`);
    }
    entries.push({
      at: record.at,
      action: record.action,
      id: record.id,
      reason: record.reason,
      comment: typeof record.comment === 'string' ? record.comment : undefined,
      actor: typeof record.actor === 'string' ? record.actor : undefined,
      confirmation: typeof record.confirmation === 'string' ? record.confirmation : undefined,
    });
  }
  return entries;
}

export function createCheckpointManager(options: ManagerOptions): CheckpointManager {
  const ledgerPath = options.ledgerPath ?? DEFAULT_LEDGER_PATH;
  const now = options.now ?? (() => new Date());
  const control = options.control;

  async function append(entry: Omit<LedgerEntry, 'at'>): Promise<LedgerEntry> {
    const stamped: LedgerEntry = { ...entry, at: now().toISOString() };
    await options.files.appendText(ledgerPath, `${JSON.stringify(stamped)}\n`);
    return stamped;
  }

  async function create(input: CreateCheckpointInput): Promise<CheckpointInfo> {
    const comment = requireText(input.comment, 'comment');
    const reason = input.reason === undefined ? comment : requireText(input.reason, 'reason');
    const info = await control.create({ comment });
    await append({ action: 'create', id: info.id, reason, comment, actor: input.actor });
    return info;
  }

  return {
    name: `manager:${control.name}`,
    ledgerPath,

    create,

    async list(listOptions: ListOptions = {}): Promise<readonly CheckpointInfo[]> {
      return await control.list(listOptions);
    },

    async diff(input: DiffCheckpointInput): Promise<UnifiedDiff> {
      assertValidCheckpointId(input.id);
      const oldPath = checkpointPath(input.id, input.path);
      const [before, after] = await Promise.all([
        options.files.readText(oldPath),
        options.files.readText(input.path),
      ]);
      return computeUnifiedDiff({
        oldPath,
        newPath: input.path,
        oldText: before,
        newText: after,
        context: input.context,
        maxLines: input.maxLines,
      });
    },

    async restore(input: RestoreCheckpointInput): Promise<RestoreResult> {
      const id = requireText(input.id, 'id');
      assertValidCheckpointId(id);
      const reason = requireText(input.reason, 'reason');
      const by = requireText(input.confirmation?.by ?? '', 'confirmation.by');
      const phrase = requireText(input.confirmation?.phrase ?? '', 'confirmation.phrase');
      if (phrase !== `restore ${id}`) {
        throw new CheckpointError(
          'confirmation_required',
          `confirmación incorrecta: se esperaba exactamente "restore ${id}"`,
        );
      }

      // `actor` es quien ejecuta la operación; `confirmation.by` es quien la
      // autoriza. Pueden ser distintos y ambos deben quedar en la bitácora.
      const actor = input.actor ?? by;
      if (input.checkpointBefore !== undefined) {
        await create({
          comment: input.checkpointBefore.comment,
          reason: `checkpoint de seguridad antes de restaurar ${id}`,
          actor,
        });
      }
      const result = await control.restore(id);
      const entry = await append({
        action: 'restore',
        id,
        reason,
        actor,
        confirmation: phrase,
      });
      return { id, raw: result.raw, entry };
    },

    async ledger(): Promise<readonly LedgerEntry[]> {
      let text: string;
      try {
        text = await options.files.readText(ledgerPath);
      } catch (cause) {
        if ((cause as { code?: string }).code === 'ENOENT'
          || (cause instanceof CheckpointError && cause.code === 'not_found')) return [];
        throw cause;
      }
      return parseLedger(text);
    },
  };
}
