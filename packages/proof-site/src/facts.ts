// Consultas deterministas sobre el FACTS.json validado. El orden de salida
// depende solo de los ids, nunca del orden del arreglo de entrada ni de la hora.

import type { FactsDocument, FactsSummary, Fact, JudgeBudget } from './types.ts';

function compareIds(left: Fact, right: Fact): number {
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

export function sortedFacts(document: FactsDocument): readonly Fact[] {
  return [...document.facts].sort(compareIds);
}

export function factsForBudget(document: FactsDocument, budget: JudgeBudget): readonly Fact[] {
  return sortedFacts(document).filter((fact) => fact.budgets.includes(budget));
}

export function summarize(document: FactsDocument): FactsSummary {
  let verified = 0;
  let pending = 0;
  let failed = 0;
  for (const fact of document.facts) {
    if (fact.status === 'verificado') verified += 1;
    else if (fact.status === 'pendiente') pending += 1;
    else failed += 1;
  }
  const total = document.facts.length;
  let overall: FactsSummary['overall'];
  if (failed > 0) overall = 'fallido';
  else if (pending > 0) overall = 'pendiente';
  else if (verified > 0) overall = 'verificado';
  else overall = 'sin-hechos';
  return { total, verified, pending, failed, overall };
}
