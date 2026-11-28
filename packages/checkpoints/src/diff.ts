// Diff unificado propio: LCS sobre líneas, hunks con contexto y formato @@.
// Sin dependencias ni llamadas a `diff`: el módulo funciona dentro de un Sprite
// con Node desnudo. Se usa contra /.sprite/checkpoints/vN/<ruta> sin restaurar.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints

import { CheckpointError, type DiffHunk, type DiffLine, type UnifiedDiff } from './port.ts';

interface Op {
  readonly kind: 'equal' | 'remove' | 'add';
  readonly text: string;
  readonly oldIndex: number | null;
  readonly newIndex: number | null;
}

export interface SplitLines {
  readonly lines: readonly string[];
  readonly finalNewline: boolean;
}

// Divide en líneas lógicas y recuerda si el archivo terminaba en salto de línea
// para emitir la marca `\ No newline at end of file`.
export function splitLines(text: string): SplitLines {
  if (text === '') return { lines: [], finalNewline: true };
  const normalized = text.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n');
  const finalNewline = parts[parts.length - 1] === '';
  if (finalNewline) parts.pop();
  return { lines: parts, finalNewline };
}

// LCS con programación dinámica. Acotado por maxLines: un archivo enorme debe
// fallar con un error tipado, no consumir memoria sin límite.
export function editScript(
  oldLines: readonly string[],
  newLines: readonly string[],
  maxLines = 2000,
): readonly Op[] {
  if (oldLines.length > maxLines || newLines.length > maxLines) {
    throw new CheckpointError(
      'too_large',
      `diff excede ${maxLines} líneas por lado (${oldLines.length} vs ${newLines.length})`,
    );
  }
  const n = oldLines.length;
  const m = newLines.length;
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const a = oldLines[i] as string;
      const b = newLines[j] as string;
      dp[i * width + j] = a === b
        ? (dp[(i + 1) * width + j + 1] as number) + 1
        : Math.max(dp[(i + 1) * width + j] as number, dp[i * width + j + 1] as number);
    }
  }

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const a = oldLines[i] as string;
    const b = newLines[j] as string;
    if (a === b) {
      ops.push({ kind: 'equal', text: a, oldIndex: i, newIndex: j });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * width + j] as number) >= (dp[i * width + j + 1] as number)) {
      ops.push({ kind: 'remove', text: a, oldIndex: i, newIndex: null });
      i += 1;
    } else {
      ops.push({ kind: 'add', text: b, oldIndex: null, newIndex: j });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: 'remove', text: oldLines[i] as string, oldIndex: i, newIndex: null });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: 'add', text: newLines[j] as string, oldIndex: null, newIndex: j });
    j += 1;
  }
  return ops;
}

function rangeText(start: number, count: number): string {
  if (count === 0) return `${start - 1},0`;
  if (count === 1) return `${start}`;
  return `${start},${count}`;
}

export function hunkHeader(oldStart: number, oldLines: number, newStart: number, newLines: number): string {
  return `@@ -${rangeText(oldStart, oldLines)} +${rangeText(newStart, newLines)} @@`;
}

export interface ComputeUnifiedDiffInput {
  readonly oldPath: string;
  readonly newPath: string;
  readonly oldText: string;
  readonly newText: string;
  readonly context?: number;
  readonly maxLines?: number;
}

// Construye el diff completo. Cada hunk lleva `context` líneas previas y el
// cambio; bloques separados por más de `context` líneas iguales se agrupan en
// hunks distintos. SALE sin contexto posterior: el rango del hunk termina en la
// última línea cambiada (formato esperado por la suite de contrato).
export function computeUnifiedDiff(input: ComputeUnifiedDiffInput): UnifiedDiff {
  const context = input.context ?? 3;
  if (!Number.isInteger(context) || context < 0) {
    throw new CheckpointError('invalid', 'context debe ser entero >= 0');
  }
  const before = splitLines(input.oldText);
  const after = splitLines(input.newText);
  for (const [label, text] of [['anterior', input.oldText], ['actual', input.newText]] as const) {
    if (text.includes('\0')) {
      throw new CheckpointError('binary', `el archivo ${label} parece binario (byte NUL)`);
    }
  }
  const ops = editScript(before.lines, after.lines, input.maxLines);
  const changed = ops.flatMap((op, index) => op.kind === 'equal' ? [] : [index]);
  const hunks: DiffHunk[] = [];
  if (changed.length === 0) {
    return { oldPath: input.oldPath, newPath: input.newPath, hunks, text: '' };
  }

  const prefixOld = new Uint32Array(ops.length + 1);
  const prefixNew = new Uint32Array(ops.length + 1);
  for (let k = 0; k < ops.length; k += 1) {
    const op = ops[k] as Op;
    prefixOld[k + 1] = (prefixOld[k] as number) + (op.kind === 'add' ? 0 : 1);
    prefixNew[k + 1] = (prefixNew[k] as number) + (op.kind === 'remove' ? 0 : 1);
  }

  let groupStart = Math.max(0, (changed[0] as number) - context);
  let groupEnd = Math.min(ops.length, (changed[0] as number) + 1);
  for (const index of changed.slice(1)) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length, index + 1);
    if (start <= groupEnd) {
      groupEnd = Math.max(groupEnd, end);
    } else {
      hunks.push(makeHunk(ops, prefixOld, prefixNew, groupStart, groupEnd, before, after));
      groupStart = start;
      groupEnd = end;
    }
  }
  hunks.push(makeHunk(ops, prefixOld, prefixNew, groupStart, groupEnd, before, after));

  const header = `--- ${input.oldPath}\n+++ ${input.newPath}\n`;
  const body = hunks.map((hunk) => `${hunk.header}\n${hunk.lines.map(renderLine).join('')}`).join('');
  return { oldPath: input.oldPath, newPath: input.newPath, hunks, text: `${header}${body}` };
}

function makeHunk(
  ops: readonly Op[],
  prefixOld: Uint32Array,
  prefixNew: Uint32Array,
  start: number,
  end: number,
  before: SplitLines,
  after: SplitLines,
): DiffHunk {
  const lines: DiffLine[] = [];
  for (let k = start; k < end; k += 1) {
    const op = ops[k] as Op;
    const isLastOld = op.oldIndex !== null && op.oldIndex === before.lines.length - 1 && !before.finalNewline;
    const isLastNew = op.newIndex !== null && op.newIndex === after.lines.length - 1 && !after.finalNewline;
    lines.push({
      kind: op.kind === 'equal' ? 'context' : op.kind === 'add' ? 'add' : 'remove',
      text: op.text,
      noNewlineAtEof: isLastOld || isLastNew,
    });
  }
  const oldLines = (prefixOld[end] as number) - (prefixOld[start] as number);
  const newLines = (prefixNew[end] as number) - (prefixNew[start] as number);
  const oldStart = (prefixOld[start] as number) + 1;
  const newStart = (prefixNew[start] as number) + 1;
  return { oldStart, oldLines, newStart, newLines, header: hunkHeader(oldStart, oldLines, newStart, newLines), lines };
}

function renderLine(line: DiffLine): string {
  const mark = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ';
  const eof = line.noNewlineAtEof ? '\\ No newline at end of file\n' : '';
  return `${mark}${line.text}\n${eof}`;
}
