// Traza observable: qué decidió el código, qué juzgó el modelo (con su
// probabilidad) y qué quedó en manos de una persona.

export type TraceEntry =
  | { readonly kind: 'code'; readonly label: string; readonly detail?: string }
  | { readonly kind: 'judgment'; readonly question: string; readonly value: number; readonly detail: string }
  | { readonly kind: 'human'; readonly label: string; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly question: string; readonly status: 'unknown' | 'skipped'; readonly reason: string };

export interface Trace {
  readonly entries: readonly TraceEntry[];
}

export class TraceBuilder {
  private readonly items: TraceEntry[] = [];
  private snapshot: Trace | null = null;

  private add(entry: TraceEntry): this {
    this.items.push(entry);
    this.snapshot = null;
    return this;
  }

  code(label: string, detail?: string): this {
    return this.add({ kind: 'code', label, detail });
  }

  judgment(question: string, value: number, detail: string): this {
    return this.add({ kind: 'judgment', question, value, detail });
  }

  human(label: string, reason: string): this {
    return this.add({ kind: 'human', label, reason });
  }

  unavailable(question: string, status: 'unknown' | 'skipped', reason: string): this {
    return this.add({ kind: 'unavailable', question, status, reason });
  }

  merge(trace: Trace): this {
    for (const entry of trace.entries) this.add(entry);
    return this;
  }

  get length(): number {
    return this.items.length;
  }

  // Una instantánea estable mientras no haya cambios: una traza inyectada y
  // devuelta por un patrón es la misma que ve quien inyectó el builder.
  build(): Trace {
    if (this.snapshot === null) this.snapshot = { entries: [...this.items] };
    return this.snapshot;
  }
}

export interface Decision<O> {
  readonly outcome: O;
  readonly source: 'code' | 'model' | 'human' | 'fallback';
  readonly trace: Trace;
}

export function emptyTrace(): Trace {
  return { entries: [] };
}

export function renderTrace(trace: Trace): string {
  return trace.entries
    .map((entry) => {
      switch (entry.kind) {
        case 'code':
          return `code     ${entry.label}${entry.detail === undefined ? '' : ` · ${entry.detail}`}`;
        case 'judgment':
          return `judgment ${entry.question} = ${entry.value.toFixed(2)} · ${entry.detail}`;
        case 'human':
          return `human    ${entry.label} · ${entry.reason}`;
        case 'unavailable':
          return `missing  ${entry.question} (${entry.status}) · ${entry.reason}`;
      }
    })
    .join('\n');
}

export function formatDecision<O>(decision: Decision<O>): string {
  const body = renderTrace(decision.trace);
  return `exit     ${JSON.stringify(decision.outcome)} [${decision.source}]\n${body}`;
}
