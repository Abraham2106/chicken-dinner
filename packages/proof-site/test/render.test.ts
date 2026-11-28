// Renderizadores puros: escapado, honestidad del estado y estabilidad byte a
// byte de las tres vistas del juez, la prueba y el ESTADO.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  escapeHtml,
  renderEstadoMarkdown,
  renderIndexPage,
  renderJudgeIndexPage,
  renderJudgePage,
  renderProofPage,
} from '../src/render.ts';
import { validFactsFixture, FIXTURE_FAILURE, FIXTURE_INJECTION_FAILURE } from '../src/testing.ts';
import type { FactsDocument } from '../src/types.ts';
import { parseFacts } from '../src/validate.ts';

test('escapeHtml cubre los cinco caracteres peligrosos', () => {
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(escapeHtml('texto plano'), 'texto plano');
});

test('las vistas del juez escapan el HTML y no ejecutan el fallo inyectado', () => {
  const long = renderJudgePage(validFactsFixture(), '10m');
  assert.ok(long.includes('&lt;script&gt;observado real&lt;/script&gt;'));
  assert.ok(!long.includes('<script>'));
  assert.ok(long.includes(FIXTURE_FAILURE.expected));
  assert.ok(long.includes('60 s'));
  assert.ok(renderJudgeIndexPage(validFactsFixture()).includes('/judge/3m'));
  assert.ok(renderIndexPage(validFactsFixture()).includes('/ESTADO.md'));
});

test('/proof agrupa los fallos primero y deja visible lo pendiente', () => {
  const html = renderProofPage(validFactsFixture());
  assert.ok(html.indexOf('id="fact-h-02"') < html.indexOf('id="fact-h-01"'));
  assert.ok(html.includes('FALLIDO'));
  assert.ok(html.includes(FIXTURE_INJECTION_FAILURE.reason));
  assert.ok(html.includes('Sin evidencia: el hecho permanece pendiente.'));
  assert.ok(html.includes('Sin limitaciones declaradas') === false);
});

test('ESTADO.md no se presenta como éxito cuando hay fallos', () => {
  const markdown = renderEstadoMarkdown(validFactsFixture());
  assert.ok(markdown.startsWith('# ESTADO — Agente de accion de gracias\n'));
  assert.ok(markdown.includes('- Estado general: **FALLIDO**'));
  assert.ok(markdown.includes('### h-02 — fallido'));
  assert.ok(markdown.includes(`- Esperado: ${FIXTURE_FAILURE.expected}`));
  assert.ok(markdown.includes(`- Observado: ${FIXTURE_FAILURE.observed}`));
  assert.ok(markdown.includes(`- Motivo: ${FIXTURE_FAILURE.reason}`));
  assert.ok(markdown.includes('**VERIFICADO**') === false);
});

test('ESTADO.md es estable y escapa pipes y comillas invertidas', () => {
  const raw = JSON.parse(JSON.stringify(validFactsFixture())) as {
    facts: Array<{ failure?: { reason: string } }>;
  };
  const failed = raw.facts[1];
  assert.ok(failed?.failure !== undefined);
  failed.failure.reason = 'valor con | tubería y `comilla`';
  const document = parseFacts(raw);
  const markdown = renderEstadoMarkdown(document);
  assert.ok(markdown.includes('valor con \\| tubería y \\`comilla\\`'));
  assert.equal(renderEstadoMarkdown(document), markdown);
  assert.equal(renderJudgePage(document, '60s'), renderJudgePage(parseFacts(raw), '60s'));
});

test('un FACTS.json sin hechos produce un estado explícitamente vacío', () => {
  const empty: FactsDocument = {
    schema: 1, project: 'sin hechos', asOf: '2026-11-27T00:00:00.000Z', facts: [], limitations: [],
  };
  const markdown = renderEstadoMarkdown(empty);
  assert.ok(markdown.includes('- Estado general: **SIN HECHOS**'));
  assert.ok(markdown.includes('No hay fallos declarados en FACTS.json.'));
  assert.ok(markdown.includes('Sin hechos verificados declarados.'));
  assert.ok(renderProofPage(empty).includes('No hay fallos declarados en FACTS.json.'));
  assert.ok(renderJudgePage(empty, '60s').includes('Sin hechos asignados a este presupuesto'));
});
