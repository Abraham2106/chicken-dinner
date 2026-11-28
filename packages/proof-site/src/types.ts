// Modelo del sitio de prueba: el FACTS.json validado, los tres presupuestos
// del juez, los puertos de entrada y las páginas deterministas generadas.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { fail } from './errors.ts';

export const JUDGE_BUDGETS = [
  { id: '60s', label: '60 s', seconds: 60 },
  { id: '3m', label: '3 min', seconds: 180 },
  { id: '10m', label: '10 min', seconds: 600 },
] as const;

export type JudgeBudget = (typeof JUDGE_BUDGETS)[number]['id'];

export const JUDGE_BUDGET_IDS: readonly JudgeBudget[] = JUDGE_BUDGETS.map((budget) => budget.id);

export interface BudgetInfo {
  readonly id: JudgeBudget;
  readonly label: string;
  readonly seconds: number;
}

export function budgetInfo(id: JudgeBudget): BudgetInfo {
  const found = JUDGE_BUDGETS.find((budget) => budget.id === id);
  if (found === undefined) fail('invalid_option', `presupuesto de juez desconocido: ${String(id)}`);
  return found;
}

export const FACT_STATUSES = ['verificado', 'pendiente', 'fallido'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export const EVIDENCE_KINDS = ['comando', 'archivo', 'url', 'test'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const STATUS_LABELS: Readonly<Record<FactStatus, string>> = {
  verificado: 'Verificado',
  pendiente: 'Pendiente',
  fallido: 'Fallido',
};

export type OverallStatus = 'fallido' | 'pendiente' | 'verificado' | 'sin-hechos';

export const OVERALL_LABELS: Readonly<Record<OverallStatus, string>> = {
  fallido: 'FALLIDO',
  pendiente: 'PENDIENTE',
  verificado: 'VERIFICADO',
  'sin-hechos': 'SIN HECHOS',
};

export interface Evidence {
  readonly kind: EvidenceKind;
  readonly ref: string;
  readonly detail: string;
  readonly observedAt: string;
}

// Un hecho fallido lleva siempre su esperado, su observado real y el motivo.
// Ninguno de los tres puede resumirse en "no" ni omitirse.
export interface Failure {
  readonly expected: string;
  readonly observed: string;
  readonly reason: string;
}

export interface Fact {
  readonly id: string;
  readonly claim: string;
  readonly status: FactStatus;
  readonly budgets: readonly JudgeBudget[];
  readonly evidence: readonly Evidence[];
  readonly failure?: Failure;
}

export interface FactsDocument {
  readonly schema: 1;
  readonly project: string;
  readonly asOf: string;
  readonly facts: readonly Fact[];
  readonly limitations: readonly string[];
}

export interface FactsSummary {
  readonly total: number;
  readonly verified: number;
  readonly pending: number;
  readonly failed: number;
  readonly overall: OverallStatus;
}

export interface SitePage {
  readonly path: string;
  readonly contentType: string;
  readonly body: string;
}

// Puerto de entrada: el servidor recibe JSON crudo (string) o un valor ya
// estructurado; la validación estricta ocurre siempre en `parseFacts`.
export interface FactsSource {
  readonly name: string;
  load(): Promise<unknown>;
}

export type RequestHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
