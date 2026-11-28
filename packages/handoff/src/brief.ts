// Generación del brief más chico posible.
//
// Diogo (https://www.completeskeptic.com/p/kv-cache-rules-everything-around):
// el agente paga por releer su contexto en cada llamada, así que el relevo debe
// ser compacto y no arrastrar transcritos. Aquí solo viajan las siete secciones
// en líneas cortas, sin la bitácora completa (que queda en el archivo) y sin
// valores secretos (redactados antes de renderizar).
// El estimador es determinista y sustituible por un tokenizador real.

import { HandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import { LIMITS, type BriefOptions, type BriefResult, type Handoff } from './types.ts';

export const REDACTION_MARK = '[REDACTED]';

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(authorization\s*[:=]\s*(?:bearer|basic)\s+)[^\s"',;}]+/gi,
  /(api[_-]?key|access[_-]?token|token|secret|password|passwd|credential)\s*[:=]\s*["']?[^\s"',;}]+/gi,
  /\b(?:sk-ant-|sk-proj-|sk-|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16})[A-Za-z0-9._-]*\b/g,
];

export function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

// Devuelve el texto con los secretos conocidos sustituidos y cuántos hubo.
// Nunca se registran los valores originales.
export function redactSecrets(value: string): { readonly text: string; readonly redactions: number } {
  let text = value;
  let redactions = 0;
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, (match: string, ...args: unknown[]) => {
      redactions += 1;
      const first = args[0];
      // El primer grupo capturado permite conservar la etiqueta (p. ej. "token=").
      if (typeof first === 'string' && /^(?:authorization|(?:api[_-]?key|access[_-]?token|token|secret|password|passwd|credential))/i.test(first)) {
        return `${first}${REDACTION_MARK}`;
      }
      return REDACTION_MARK;
    });
  }
  return { text, redactions };
}

export function briefSafe(value: string): string {
  return normalizeInline(redactSecrets(value).text);
}

// heurística: ~4 caracteres por token. El llamador puede inyectar su propio
// contador con BriefOptions.countTokens si conoce el tokenizador del modelo.
export function estimateTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}

export function coreBriefLines(handoff: Handoff): readonly string[] {
  const model = handoff.identity.model === undefined ? '' : ` / ${briefSafe(handoff.identity.model)}`;
  const lines: string[] = [
    `HANDOFF ${handoff.id} parent=${handoff.parent ?? 'none'} schema=${handoff.schema}`,
    `WHO ${briefSafe(handoff.identity.name)} / ${briefSafe(handoff.identity.role)}${model}`,
    `GOAL ${briefSafe(handoff.objective)}`,
    `STATE [${briefSafe(handoff.status.phase)}] ${briefSafe(handoff.status.summary)}`,
  ];
  for (const item of handoff.pending) lines.push(`OPEN ${item.priority} ${item.id}: ${briefSafe(item.text)}${item.owner === undefined ? '' : ` @${briefSafe(item.owner)}`}`);
  for (const item of handoff.decisions) lines.push(`DEC ${item.id}: ${briefSafe(item.text)}`);
  for (const item of handoff.risks) lines.push(`RISK ${item.severity} ${item.id}: ${briefSafe(item.text)}`);
  for (const item of handoff.evidence) lines.push(`EVID ${briefSafe(item.path)}`);
  lines.push(`FULL ${handoff.id} log=${handoff.log.length}`);

  let redactions = 0;
  for (const value of handoffStrings(handoff)) redactions += redactSecrets(value).redactions;
  if (redactions > 0) lines.push(`REDACTED ${redactions}`);
  return lines;
}

// Todas las cadenas del relevo, para contar redacciones sin mirar los valores.
export function handoffStrings(handoff: Handoff): readonly string[] {
  return [
    handoff.identity.name,
    handoff.identity.role,
    ...(handoff.identity.model === undefined ? [] : [handoff.identity.model]),
    handoff.objective,
    handoff.status.phase,
    handoff.status.summary,
    ...handoff.log.flatMap((e) => [e.at, e.text]),
    ...handoff.pending.flatMap((p) => [p.id, p.text, ...(p.owner === undefined ? [] : [p.owner])]),
    ...handoff.decisions.flatMap((d) => [d.id, d.text, d.at, ...(d.rationale === undefined ? [] : [d.rationale])]),
    ...handoff.risks.flatMap((r) => [r.id, r.text, ...(r.mitigation === undefined ? [] : [r.mitigation])]),
    ...handoff.evidence.flatMap((e) => [e.path, ...(e.note === undefined ? [] : [e.note]), ...(e.sha1 === undefined ? [] : [e.sha1])]),
  ];
}

// El brief siempre incluye las siete secciones. Si ni eso cabe, falla:
// recortar en silencio perdería decisiones o preguntas abiertas.
export function toBrief(handoffValue: unknown, options: BriefOptions = {}): BriefResult {
  const handoff = assertHandoff(handoffValue);
  const budget = options.maxTokens ?? LIMITS.maxBriefTokens;
  if (!Number.isInteger(budget) || budget < 1) {
    throw new HandoffError('invalid_option', 'maxTokens debe ser un entero positivo');
  }
  const count = options.countTokens ?? estimateTokens;
  // El presupuesto se mide sobre el texto realmente devuelto, incluido el
  // salto de línea final: contar una cadena más corta permitía excederlo en 1.
  const render = (rows: readonly string[]): string => `${rows.join('\n')}\n`;
  const lines = [...coreBriefLines(handoff)];
  const included: string[] = ['core'];

  const coreTokens = count(render(lines));
  if (coreTokens > budget) {
    throw new HandoffError('brief_budget', `el brief mínimo necesita ${coreTokens} tokens y el límite es ${budget}`);
  }

  if (options.includeLastLog !== false) {
    const last = handoff.log[handoff.log.length - 1];
    if (last !== undefined) {
      const candidate = `LAST ${last.at} ${briefSafe(last.text)}`;
      const withLog = [...lines, candidate];
      if (count(render(withLog)) <= budget) {
        lines.push(candidate);
        included.push('last_log');
      }
    }
  }

  const text = render(lines);
  return { text, tokens: count(text), budget, included };
}
