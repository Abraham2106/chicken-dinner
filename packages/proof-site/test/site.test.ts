// Dominio determinista: orden de hechos, resumen honesto, selección por
// presupuesto y el conjunto exacto de páginas que genera el sitio.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isProofSiteError } from '../src/errors.ts';
import { factsForBudget, sortedFacts, summarize } from '../src/facts.ts';
import { buildSite } from '../src/site.ts';
import { budgetInfo } from '../src/types.ts';
import type { FactsDocument, JudgeBudget } from '../src/types.ts';
import { parseFacts } from '../src/validate.ts';
import { factsJsonFixture, validFactsFixture } from '../src/testing.ts';

test('buildSite produce siete páginas fijas, en orden y con su tipo', () => {
  const pages = buildSite(validFactsFixture());
  assert.deepEqual(pages.map((page) => page.path), [
    '/', '/judge', '/judge/60s', '/judge/3m', '/judge/10m', '/proof', '/ESTADO.md',
  ]);
  for (const page of pages) {
    assert.ok(page.contentType.startsWith('text/'));
    assert.ok(page.body.length > 0, `${page.path} está vacío`);
  }
  assert.equal(pages[6]?.contentType, 'text/markdown; charset=utf-8');
});

test('buildSite es determinista y valida aunque el objeto llegue tecificado', () => {
  assert.deepEqual(buildSite(validFactsFixture()), buildSite(validFactsFixture()));
  assert.throws(
    () => buildSite({ schema: 2 } as unknown as FactsDocument),
    (error: unknown) => isProofSiteError(error, 'invalid_facts'),
  );
});

test('sortedFacts ignora el orden del arreglo de entrada', () => {
  const raw = JSON.parse(factsJsonFixture()) as { facts: unknown[] };
  raw.facts.reverse();
  const document = parseFacts(raw);
  assert.deepEqual(sortedFacts(document).map((fact) => fact.id), [
    'h-01', 'h-02', 'h-03', 'h-04', 'h-05', 'h-06',
  ]);
});

test('summarize cuenta los estados y prioriza los fallos', () => {
  assert.deepEqual(summarize(validFactsFixture()), {
    total: 6, verified: 3, pending: 1, failed: 2, overall: 'fallido',
  });
  const base = validFactsFixture();
  const withoutFailures: FactsDocument = {
    ...base,
    facts: base.facts.map((fact) => fact.status === 'fallido' ? { ...fact, status: 'verificado' as const } : fact),
  };
  assert.equal(summarize(withoutFailures).overall, 'pendiente');
  const noPending: FactsDocument = {
    ...withoutFailures,
    facts: withoutFailures.facts.map((fact) => fact.status === 'pendiente' ? { ...fact, status: 'verificado' as const } : fact),
  };
  assert.equal(summarize(noPending).overall, 'verificado');
  assert.equal(summarize({ ...base, facts: [] }).overall, 'sin-hechos');
});

test('factsForBudget respeta los tres presupuestos literalmente', () => {
  const document = validFactsFixture();
  assert.deepEqual(factsForBudget(document, '60s').map((fact) => fact.id), ['h-01', 'h-02', 'h-06']);
  assert.deepEqual(factsForBudget(document, '3m').map((fact) => fact.id), ['h-01', 'h-02', 'h-03']);
  assert.deepEqual(factsForBudget(document, '10m').map((fact) => fact.id), ['h-01', 'h-02', 'h-03', 'h-04', 'h-05']);
  assert.deepEqual(factsForBudget({ ...document, facts: [] }, '60s'), []);
});

test('budgetInfo devuelve las etiquetas y segundos acordados', () => {
  assert.deepEqual(budgetInfo('60s'), { id: '60s', label: '60 s', seconds: 60 });
  assert.deepEqual(budgetInfo('3m'), { id: '3m', label: '3 min', seconds: 180 });
  assert.deepEqual(budgetInfo('10m'), { id: '10m', label: '10 min', seconds: 600 });
  assert.throws(
    () => budgetInfo('1h' as JudgeBudget),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
});
