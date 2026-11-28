// Tablas de verdad declarativas: el modelo entrega probabilidades, el código
// evalúa condiciones y elige la salida. Una condición sin respuesta bloquea
// la tabla; nunca se evalúa como falsa para caer en la fila "otherwise".

import { DecisionError } from './errors.ts';
import { TraceBuilder } from './trace.ts';
import type { Trace } from './trace.ts';

export type FactValue = string | number | boolean | null;

export interface TruthInput {
  readonly facts: Readonly<Record<string, FactValue>>;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly unavailable?: readonly string[];
}

export type Condition =
  | { readonly kind: 'fact'; readonly key: string; readonly equals: FactValue }
  | { readonly kind: 'atLeast'; readonly key: string; readonly value: number }
  | { readonly kind: 'atMost'; readonly key: string; readonly value: number };

export interface TruthRow<O> {
  readonly label: string;
  readonly when: readonly Condition[];
  readonly exit: O;
}

export type TableResult<O> =
  | { readonly status: 'matched'; readonly exit: O; readonly row: string; readonly trace: Trace }
  | { readonly status: 'no_match'; readonly trace: Trace }
  | { readonly status: 'unavailable'; readonly keys: readonly string[]; readonly trace: Trace };

function checkCondition(condition: Condition, input: TruthInput): boolean {
  if (condition.kind === 'fact') return input.facts[condition.key] === condition.equals;
  const value = input.probabilities[condition.key];
  if (value === undefined || !Number.isFinite(value)) {
    throw new DecisionError('invalid_answer', `probabilidad inválida para ${condition.key}`);
  }
  return condition.kind === 'atLeast' ? value >= condition.value : value <= condition.value;
}

export function evaluateTruthTable<O>(rows: readonly TruthRow<O>[], input: TruthInput): TableResult<O> {
  const builder = new TraceBuilder();
  const blocked = new Set<string>(input.unavailable ?? []);
  for (const row of rows) {
    for (const condition of row.when) {
      if (condition.kind === 'fact') continue;
      if (input.probabilities[condition.key] === undefined) blocked.add(condition.key);
    }
  }
  if (blocked.size > 0) {
    const keys = [...blocked].sort();
    builder.code('tabla bloqueada', keys.join(', '));
    return { status: 'unavailable', keys, trace: builder.build() };
  }

  for (const row of rows) {
    let matches = true;
    for (const condition of row.when) {
      const holds = checkCondition(condition, input);
      builder.code(`${row.label} · ${condition.kind}:${condition.key}`, holds ? 'cierto' : 'falso');
      if (!holds) {
        matches = false;
        break;
      }
    }
    if (matches) {
      builder.code('fila elegida', row.label);
      return { status: 'matched', exit: row.exit, row: row.label, trace: builder.build() };
    }
  }
  builder.code('sin fila aplicable');
  return { status: 'no_match', trace: builder.build() };
}
