// Parser de criterios en markdown. Formato aceptado (uno por línea, lista con viñeta
// o numeración; el id y el tipo son opcionales):
//
//   - `C1` (claim-evidence) Toda afirmación del informe está respaldada por un comando.
//   1. [x] (new-tests) Los tests nuevos fallan sin el cambio.
//   - Hizo lo pedido y nada más.                      -> tipo `custom`, id derivado
//
// Los tipos son: claim-evidence, new-tests, scope, command-reuse, custom.
// La regla de los cinco criterios y el escalado viene de
// https://fly.io/blog/holding-the-door-for-agents/
// createHash: https://nodejs.org/api/crypto.html#cryptocreatehashalgorithm-options

import { createHash } from 'node:crypto';
import { CRITERION_KINDS, type Criterion, type CriterionKind, type ParsedCriteria } from './types.ts';
import { ScorerError } from './errors.ts';

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(?:`([^`]+)`\s+)?(?:\(([a-z][a-z-]*)\)\s+)?(\S(?:.*\S)?)\s*$/;
const EXPLICIT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

function isKind(value: string): value is CriterionKind {
  return (CRITERION_KINDS as readonly string[]).includes(value);
}

export function idFromText(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 8);
  return `${slug || 'criterio'}-${hash}`;
}

export function parseCriteria(raw: string, source = 'criteria.md'): ParsedCriteria {
  if (typeof raw !== 'string') throw new ScorerError('invalid_criteria', 'el markdown debe ser texto');
  const criteria: Criterion[] = [];
  const seen = new Map<string, number>();

  raw.split(/\r?\n/).forEach((line, index) => {
    const match = ITEM.exec(line);
    if (match === null) return;
    const lineNumber = index + 1;
    const explicitId = match[1];
    const tag = match[2];
    const text = match[3];
    if (text === undefined || text.length === 0) return;

    if (explicitId !== undefined && !EXPLICIT_ID.test(explicitId)) {
      throw new ScorerError('invalid_criteria', `id de criterio inválido en línea ${lineNumber}: ${explicitId}`);
    }
    if (tag !== undefined && !isKind(tag)) {
      throw new ScorerError('invalid_criteria', `tipo de criterio desconocido en línea ${lineNumber}: ${tag}`);
    }
    const id = explicitId ?? idFromText(text);
    const previous = seen.get(id);
    if (previous !== undefined) {
      throw new ScorerError('invalid_criteria', `id de criterio duplicado ${id} (líneas ${previous} y ${lineNumber})`);
    }
    seen.set(id, lineNumber);
    criteria.push({ id, text, kind: tag ?? 'custom', line: lineNumber });
  });

  if (criteria.length === 0) {
    throw new ScorerError('invalid_criteria', `no se encontraron criterios en ${source}`);
  }
  return { source, raw, criteria };
}

export async function readCriteria(
  path: string,
  readFile: (path: string) => Promise<string>,
): Promise<ParsedCriteria> {
  let raw: string;
  try {
    raw = await readFile(path);
  } catch (cause) {
    throw new ScorerError('io', `no se pudo leer los criterios de ${path}`, { cause });
  }
  return parseCriteria(raw, path);
}
