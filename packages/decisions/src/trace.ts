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

  code(label: string, detail?: string): this {
    this.items.push({ kind: 'code', label, detail });
    return this;
  }

  judgment(question: string, value: number, detail: string): this {
    this.items.push({ kind: 'judgment', question, value, detail });
    return this;
  }

  human(label: string, reason: string): this {
    this.items.push({ kind: 'human', label, reason });
    return this;
  }

  unavailable(question: string, status: 'unknown' | 'skipped', reason: string): this {
    this.items.push({ kind: 'unavailable', question, status, reason });
    return this;
  }

  merge(trace: Trace): this {
    this.items.push(...trace.entries);
    return this;
  }

  get length(): number {
    return this.items.length;
  }

  build(): Trace {
    return { entries: [...this.items] };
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
