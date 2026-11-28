// Única fuente de verdad de las rutas: el servidor HTTP y el generador de
// archivos estáticos consumen las mismas páginas, en el mismo orden.

import {
  renderEstadoMarkdown,
  renderIndexPage,
  renderJudgeIndexPage,
  renderJudgePage,
  renderProofPage,
} from './render.ts';
import { parseFacts } from './validate.ts';
import type { FactsDocument, SitePage } from './types.ts';

const HTML = 'text/html; charset=utf-8';
const MARKDOWN = 'text/markdown; charset=utf-8';

export function buildSite(document: FactsDocument): readonly SitePage[] {
  // Validación de frontera: ni siquiera un objeto tecificado de mano se sirve
  // sin pasar por el parser estricto.
  const facts = parseFacts(document);
  return [
    { path: '/', contentType: HTML, body: renderIndexPage(facts) },
    { path: '/judge', contentType: HTML, body: renderJudgeIndexPage(facts) },
    { path: '/judge/60s', contentType: HTML, body: renderJudgePage(facts, '60s') },
    { path: '/judge/3m', contentType: HTML, body: renderJudgePage(facts, '3m') },
    { path: '/judge/10m', contentType: HTML, body: renderJudgePage(facts, '10m') },
    { path: '/proof', contentType: HTML, body: renderProofPage(facts) },
    { path: '/ESTADO.md', contentType: MARKDOWN, body: renderEstadoMarkdown(facts) },
  ];
}
