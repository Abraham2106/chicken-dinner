// Renderizadores puros: con el mismo FACTS.json producen exactamente el mismo
// HTML y el mismo markdown. No leen reloj, azar, entorno ni red.

import { factsForBudget, sortedFacts, summarize } from './facts.ts';
import { budgetInfo, OVERALL_LABELS, STATUS_LABELS } from './types.ts';
import type { FactsDocument, Fact, JudgeBudget } from './types.ts';

const STYLE = `
:root { color-scheme: light; font-family: system-ui, sans-serif; line-height: 1.5; }
body { margin: 0 auto; padding: 1.5rem; max-width: 60rem; color: #17202a; }
header nav { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-bottom: 1.5rem; }
a { color: #0b5394; }
.fact { border-left: 0.3rem solid #888; margin: 1rem 0; padding: 0.5rem 1rem; background: #f7f8fa; }
.fact.verificado { border-color: #1e7d34; }
.fact.pendiente { border-color: #9a6b00; }
.fact.fallido { border-color: #b00020; background: #fff3f4; }
.failure { margin-top: 0.5rem; padding: 0.5rem 0.75rem; background: #ffe9ec; }
.notice { padding: 0.75rem; background: #fff8e1; border: 1px solid #d8b45a; }
.empty { color: #555; font-style: italic; }
code { overflow-wrap: anywhere; }
footer { border-top: 1px solid #ddd; margin-top: 2rem; padding-top: 0.75rem; color: #555; font-size: 0.85rem; }
`;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nav(): string {
  return [
    '<a href="/">Inicio</a>',
    '<a href="/judge/60s">Juez 60 s</a>',
    '<a href="/judge/3m">Juez 3 min</a>',
    '<a href="/judge/10m">Juez 10 min</a>',
    '<a href="/proof">Prueba</a>',
    '<a href="/ESTADO.md">ESTADO.md</a>',
  ].join('\n');
}

function shell(document: FactsDocument, title: string, content: string): string {
  return [
    '<!doctype html>',
    '<html lang="es">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    `<header><nav>${nav()}</nav></header>`,
    '<main>',
    content,
    '</main>',
    `<footer>FACTS.json de ${escapeHtml(document.asOf)} · ${escapeHtml(document.project)} · salida determinista, sin reloj del sistema</footer>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function renderEvidence(fact: Fact): string {
  if (fact.evidence.length === 0) {
    return '<p class="empty">Sin evidencia: el hecho permanece pendiente.</p>';
  }
  const items = fact.evidence.map((evidence) =>
    `<li><strong>${escapeHtml(evidence.kind)}</strong>: <code>${escapeHtml(evidence.ref)}</code> — ${escapeHtml(evidence.detail)} <small>(observado ${escapeHtml(evidence.observedAt)})</small></li>`);
  return `<ul class="evidence">${items.join('\n')}</ul>`;
}

function renderFailure(fact: Fact): string {
  const failure = fact.failure;
  if (failure === undefined) return '';
  return [
    '<div class="failure">',
    '<h4>Fallo real (sin maquillar)</h4>',
    '<dl>',
    `<dt>Esperado</dt><dd>${escapeHtml(failure.expected)}</dd>`,
    `<dt>Observado</dt><dd>${escapeHtml(failure.observed)}</dd>`,
    `<dt>Motivo</dt><dd>${escapeHtml(failure.reason)}</dd>`,
    '</dl>',
    '</div>',
  ].join('\n');
}

function renderFact(fact: Fact): string {
  return [
    `<section class="fact ${fact.status}" id="fact-${escapeHtml(fact.id)}">`,
    `<h3>${escapeHtml(fact.id)} — ${STATUS_LABELS[fact.status]}</h3>`,
    `<p>${escapeHtml(fact.claim)}</p>`,
    renderEvidence(fact),
    renderFailure(fact),
    '</section>',
  ].join('\n');
}

function renderFactList(facts: readonly Fact[], emptyMessage: string): string {
  if (facts.length === 0) return `<p class="empty">${escapeHtml(emptyMessage)}</p>`;
  return `<ol class="facts">${facts.map((fact) => `<li>${renderFact(fact)}</li>`).join('\n')}</ol>`;
}

function statusCounts(facts: readonly Fact[]): { verified: number; pending: number; failed: number } {
  let verified = 0;
  let pending = 0;
  let failed = 0;
  for (const fact of facts) {
    if (fact.status === 'verificado') verified += 1;
    else if (fact.status === 'pendiente') pending += 1;
    else failed += 1;
  }
  return { verified, pending, failed };
}

export function renderIndexPage(document: FactsDocument): string {
  const summary = summarize(document);
  const content = [
    `<h1>${escapeHtml(document.project)}</h1>`,
    '<p>Sitio de prueba generado desde un FACTS.json validado. Las tres vistas del juez tienen presupuestos distintos; la prueba y el ESTADO.md muestran los fallos sin ocultarlos.</p>',
    `<p class="notice">Estado general: <strong>${OVERALL_LABELS[summary.overall]}</strong> · ${summary.total} hechos (${summary.verified} verificados, ${summary.pending} pendientes, ${summary.failed} fallidos).</p>`,
    '<h2>Rutas</h2>',
    '<ul><li><a href="/judge/60s">/judge/60s</a></li><li><a href="/judge/3m">/judge/3m</a></li><li><a href="/judge/10m">/judge/10m</a></li><li><a href="/proof">/proof</a></li><li><a href="/ESTADO.md">/ESTADO.md</a></li></ul>',
  ].join('\n');
  return shell(document, `${document.project} · sitio de prueba`, content);
}

export function renderJudgeIndexPage(document: FactsDocument): string {
  const rows = [
    { budget: '60s' as const },
    { budget: '3m' as const },
    { budget: '10m' as const },
  ].map(({ budget }) => {
    const info = budgetInfo(budget);
    const facts = factsForBudget(document, budget);
    return `<li><a href="/judge/${info.id}">${escapeHtml(info.label)}</a> — ${facts.length} hechos, ${statusCounts(facts).failed} fallidos</li>`;
  });
  const content = [
    '<h1>Juez</h1>',
    '<p>Tres presupuestos fijos. Cada vista incluye los fallos de sus hechos: un presupuesto corto no es una excusa para maquillar el resultado.</p>',
    `<ul>${rows.join('\n')}</ul>`,
  ].join('\n');
  return shell(document, `Juez · ${document.project}`, content);
}

export function renderJudgePage(document: FactsDocument, budget: JudgeBudget): string {
  const info = budgetInfo(budget);
  const facts = factsForBudget(document, budget);
  const counts = statusCounts(facts);
  const summary = summarize(document);
  const content = [
    `<h1>Juez · ${escapeHtml(info.label)}</h1>`,
    `<p>Proyecto <strong>${escapeHtml(document.project)}</strong>. Presupuesto: ${info.seconds} segundos.</p>`,
    `<p>${facts.length} hechos asignados: ${counts.verified} verificados, ${counts.pending} pendientes, ${counts.failed} fallidos.</p>`,
    `<p class="notice">Estado general del FACTS.json: <strong>${OVERALL_LABELS[summary.overall]}</strong>. Los fallos se muestran con su observación real; ver <a href="/proof">/proof</a> para el detalle completo.</p>`,
    renderFactList(facts, 'Sin hechos asignados a este presupuesto: no hay verificación que mostrar.'),
  ].join('\n');
  return shell(document, `Juez ${info.label} · ${document.project}`, content);
}

export function renderProofPage(document: FactsDocument): string {
  const summary = summarize(document);
  const facts = sortedFacts(document);
  const failed = facts.filter((fact) => fact.status === 'fallido');
  const rest = facts.filter((fact) => fact.status !== 'fallido');
  const limitations = document.limitations;
  const content = [
    `<h1>Prueba · ${escapeHtml(document.project)}</h1>`,
    `<p>FACTS.json de ${escapeHtml(document.asOf)}. Estado general: <strong>${OVERALL_LABELS[summary.overall]}</strong> (${summary.failed} fallidos, ${summary.pending} pendientes, ${summary.verified} verificados).</p>`,
    '<p class="notice">Esta página no filtra ni suaviza los fallos: muestra esperado, observado y motivo tal como están declarados.</p>',
    '<h2>Fallos</h2>',
    renderFactList(failed, 'No hay fallos declarados en FACTS.json. Eso no demuestra que no existan.'),
    '<h2>Resto de hechos</h2>',
    renderFactList(rest, 'No hay otros hechos declarados en FACTS.json.'),
    '<h2>Limitaciones conocidas</h2>',
    limitations.length === 0
      ? '<p class="empty">Sin limitaciones declaradas en FACTS.json.</p>'
      : `<ul>${limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n')}</ul>`,
  ].join('\n');
  return shell(document, `Prueba · ${document.project}`, content);
}

function md(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').replace(/`/g, '\\`').trim();
}

function evidenceLine(fact: Fact): string {
  if (fact.evidence.length === 0) return '- Evidencia: sin evidencia; el hecho sigue pendiente.';
  const items = fact.evidence.map((evidence) =>
    `${evidence.kind}: ${md(evidence.ref)} (${md(evidence.detail)}, observado ${evidence.observedAt})`);
  return `- Evidencia: ${items.join('; ')}`;
}

function failureLines(fact: Fact): readonly string[] {
  const failure = fact.failure;
  if (failure === undefined) return [];
  return [
    `- Esperado: ${md(failure.expected)}`,
    `- Observado: ${md(failure.observed)}`,
    `- Motivo: ${md(failure.reason)}`,
  ];
}

export function renderEstadoMarkdown(document: FactsDocument): string {
  const summary = summarize(document);
  const facts = sortedFacts(document);
  const lines: string[] = [
    `# ESTADO — ${md(document.project)}`,
    '',
    `- Estado general: **${OVERALL_LABELS[summary.overall]}**`,
    `- Fuente: FACTS.json con fecha ${document.asOf}; sin reloj del sistema`,
    `- Hechos: ${summary.total} (${summary.verified} verificados, ${summary.pending} pendientes, ${summary.failed} fallidos)`,
    '',
  ];

  const failed = facts.filter((fact) => fact.status === 'fallido');
  lines.push('## Fallos reales', '');
  if (failed.length === 0) {
    lines.push('No hay fallos declarados en FACTS.json. Eso no demuestra que no existan.', '');
  } else {
    for (const fact of failed) {
      lines.push(`### ${fact.id} — fallido`, `- Afirmación: ${md(fact.claim)}`, ...failureLines(fact), evidenceLine(fact), '');
    }
  }

  lines.push('## Pendientes', '');
  const pending = facts.filter((fact) => fact.status === 'pendiente');
  if (pending.length === 0) lines.push('Sin hechos pendientes declarados.', '');
  else for (const fact of pending) lines.push(`- ${fact.id}: ${md(fact.claim)}`, evidenceLine(fact));

  lines.push('', '## Verificados', '');
  const verified = facts.filter((fact) => fact.status === 'verificado');
  if (verified.length === 0) lines.push('Sin hechos verificados declarados.', '');
  else for (const fact of verified) lines.push(`- ${fact.id}: ${md(fact.claim)}`, evidenceLine(fact));

  lines.push('', '## Limitaciones conocidas', '');
  if (document.limitations.length === 0) lines.push('Sin limitaciones declaradas en FACTS.json.', '');
  else for (const limitation of document.limitations) lines.push(`- ${md(limitation)}`);

  lines.push('', 'Esta página es honesta por construcción: si el estado general no es VERIFICADO, no se presenta como éxito.');
  return `${lines.join('\n')}\n`;
}
