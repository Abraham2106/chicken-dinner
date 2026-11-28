// Diff unificado sin dependencias: LCS sobre líneas y formato @@ -a,b +c,d @@.
// Se usa para proponer un cambio al markdown de instrucciones; este módulo solo
// produce el texto del diff, nunca lo aplica.

export interface DiffLine {
  readonly kind: 'equal' | 'add' | 'remove';
  readonly text: string;
}

export interface UnifiedDiffOptions {
  readonly from?: string;
  readonly to?: string;
  readonly context?: number;
}

export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '' && text.endsWith('\n')) lines.pop();
  return lines;
}

export function diffLines(oldText: string, newText: string): readonly DiffLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const stride = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * stride);
  const at = (i: number, j: number): number => lcs[i * stride + j] ?? 0;

  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * stride + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'equal', text: a[i] ?? '' });
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      out.push({ kind: 'remove', text: a[i] ?? '' });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j] ?? '' });
      j++;
    }
  }
  while (i < a.length) {
    out.push({ kind: 'remove', text: a[i] ?? '' });
    i++;
  }
  while (j < b.length) {
    out.push({ kind: 'add', text: b[j] ?? '' });
    j++;
  }
  return out;
}

function formatRange(start: number, count: number): string {
  if (count === 0) return `${start - 1},0`;
  if (count === 1) return `${start}`;
  return `${start},${count}`;
}

export function unifiedDiff(oldText: string, newText: string, options: UnifiedDiffOptions = {}): string {
  const context = options.context ?? 3;
  if (!Number.isInteger(context) || context < 0) throw new Error('context debe ser un entero >= 0');
  const operations = diffLines(oldText, newText);
  if (operations.every((operation) => operation.kind === 'equal')) return '';

  const positions: { old: number; neo: number }[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const operation of operations) {
    positions.push({ old: oldLine, neo: newLine });
    if (operation.kind !== 'add') oldLine++;
    if (operation.kind !== 'remove') newLine++;
  }

  const changes = operations
    .map((operation, index) => (operation.kind === 'equal' ? -1 : index))
    .filter((index) => index >= 0);
  const blocks: { start: number; end: number }[] = [];
  let first = changes[0] ?? 0;
  let last = first;
  for (const index of changes.slice(1)) {
    if (index - last <= 2 * context + 1) {
      last = index;
      continue;
    }
    blocks.push({ start: Math.max(0, first - context), end: Math.min(operations.length, last + context + 1) });
    first = index;
    last = index;
  }
  blocks.push({ start: Math.max(0, first - context), end: Math.min(operations.length, last + context + 1) });

  const merged: { start: number; end: number }[] = [];
  for (const block of blocks) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && block.start <= previous.end) previous.end = Math.max(previous.end, block.end);
    else merged.push({ ...block });
  }

  const lines = [`--- ${options.from ?? 'a/instructions.md'}`, `+++ ${options.to ?? 'b/instructions.md'}`];
  for (const block of merged) {
    const slice = operations.slice(block.start, block.end);
    const oldOffset = slice.findIndex((operation) => operation.kind !== 'add');
    const newOffset = slice.findIndex((operation) => operation.kind !== 'remove');
    const oldStart = positions[block.start + (oldOffset >= 0 ? oldOffset : 0)]?.old ?? 0;
    const newStart = positions[block.start + (newOffset >= 0 ? newOffset : 0)]?.neo ?? 0;
    const oldCount = slice.filter((operation) => operation.kind !== 'add').length;
    const newCount = slice.filter((operation) => operation.kind !== 'remove').length;
    lines.push(`@@ -${formatRange(oldStart, oldCount)} +${formatRange(newStart, newCount)} @@`);
    for (const operation of slice) {
      const prefix = operation.kind === 'add' ? '+' : operation.kind === 'remove' ? '-' : ' ';
      lines.push(`${prefix}${operation.text}`);
    }
  }
  return lines.join('\n') + '\n';
}
