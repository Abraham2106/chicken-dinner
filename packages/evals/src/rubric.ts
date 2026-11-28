// Rúbrica fija e inmutable. La definición se congela por completo y queda
// anclada a una huella sha256: un juez que cambie criterios, pesos, niveles o
// umbral es rechazado con `rubric_mismatch`, nunca interpretado como un "no".

import { EvalsError } from './errors.ts';
import type { Rubric, RubricCriterion, RubricLevel, RubricSpec } from './types.ts';
import { canonicalJson, deepFreeze, requireFinite, requireInteger, requireNonEmpty, sha256Hex, unique } from './util.ts';

const LEVELS: readonly RubricLevel[] = [
  { score: 0, label: 'insuficiente', description: 'No cumple el criterio o contradice la evidencia.' },
  { score: 1, label: 'parcial', description: 'Aparición tangencial; faltan partes esenciales.' },
  { score: 2, label: 'aceptable', description: 'Cumple lo pedido sin detalles verificables suficientes.' },
  { score: 3, label: 'sólido', description: 'Cumple por completo y puede verificarse sin inferencias.' },
];

/** Rúbrica integrada: cuatro criterios con niveles anclados y umbral 2. */
export const DEFAULT_RUBRIC: Rubric = Object.freeze(
  createRubric({
    id: 'respuesta-verificable',
    version: 1,
    passScore: 2,
    criteria: [
      {
        id: 'correccion',
        weight: 3,
        description: 'Las afirmaciones son verdaderas y no contradicen la evidencia disponible.',
        levels: LEVELS,
      },
      {
        id: 'completitud',
        weight: 2,
        description: 'Cubre todos los puntos explícitamente pedidos.',
        levels: LEVELS,
      },
      {
        id: 'evidencia',
        weight: 2,
        description: 'Cita datos o fuentes comprobables sin inventarlos.',
        levels: LEVELS,
      },
      {
        id: 'claridad',
        weight: 1,
        description: 'Respuesta legible, estructurada y sin ambigüedad.',
        levels: LEVELS,
      },
    ],
  }),
);

/** Huella canónica de una definición de rúbrica (sin incluir la huella misma). */
export function rubricDigest(spec: RubricSpec): string {
  const payload = {
    id: spec.id,
    version: spec.version,
    criteria: spec.criteria.map((criterion) => ({
      id: criterion.id,
      weight: criterion.weight,
      description: criterion.description,
      levels: criterion.levels.map((level) => ({
        score: level.score,
        label: level.label,
        description: level.description,
      })),
    })),
    passScore: spec.passScore,
  };
  return sha256Hex(canonicalJson(payload));
}

function validateCriterion(value: unknown, index: number): RubricCriterion {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EvalsError('invalid_rubric', `$.criteria[${index}] debe ser un objeto`);
  }
  const candidate = value as Record<string, unknown>;
  const id = requireNonEmpty(candidate['id'], `$.criteria[${index}].id`);
  const description = requireNonEmpty(candidate['description'], `$.criteria[${index}].description`);
  const weight = requireFinite(candidate['weight'], `$.criteria[${index}].weight`);
  if (weight <= 0) {
    throw new EvalsError('invalid_rubric', `$.criteria[${index}].weight debe ser positivo`);
  }
  if (!Array.isArray(candidate['levels']) || candidate['levels'].length < 2) {
    throw new EvalsError('invalid_rubric', `$.criteria[${index}].levels necesita al menos dos niveles`);
  }
  const levels: RubricLevel[] = candidate['levels'].map((raw, levelIndex) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new EvalsError('invalid_rubric', `$.criteria[${index}].levels[${levelIndex}] debe ser un objeto`);
    }
    const item = raw as Record<string, unknown>;
    return {
      score: requireFinite(item['score'], `$.criteria[${index}].levels[${levelIndex}].score`),
      label: requireNonEmpty(item['label'], `$.criteria[${index}].levels[${levelIndex}].label`),
      description: requireNonEmpty(item['description'], `$.criteria[${index}].levels[${levelIndex}].description`),
    };
  });
  for (let i = 1; i < levels.length; i += 1) {
    const previous = levels[i - 1];
    const current = levels[i];
    if (previous === undefined || current === undefined || current.score <= previous.score) {
      throw new EvalsError('invalid_rubric', `$.criteria[${index}].levels debe estar ordenado por score creciente`);
    }
  }
  return { id, weight, description, levels };
}

function validateSpec(value: unknown): RubricSpec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EvalsError('invalid_rubric', 'la rúbrica debe ser un objeto');
  }
  const candidate = value as Record<string, unknown>;
  const id = requireNonEmpty(candidate['id'], '$.id');
  const version = requireInteger(candidate['version'], '$.version', 1);
  if (!Array.isArray(candidate['criteria']) || candidate['criteria'].length === 0) {
    throw new EvalsError('invalid_rubric', '$.criteria necesita al menos un criterio');
  }
  const criteria = candidate['criteria'].map((item, index) => validateCriterion(item, index));
  const ids = unique(criteria.map((criterion) => criterion.id));
  if (ids.length !== criteria.length) {
    throw new EvalsError('invalid_rubric', '$.criteria contiene ids repetidos');
  }
  const passScore = requireFinite(candidate['passScore'], '$.passScore');
  const scores = criteria.flatMap((criterion) => criterion.levels.map((level) => level.score));
  const minimum = Math.min(...scores);
  const maximum = Math.max(...scores);
  if (passScore < minimum || passScore > maximum) {
    throw new EvalsError('invalid_rubric', `$.passScore debe estar entre ${minimum} y ${maximum}`);
  }
  return { id, version, criteria, passScore };
}

/** Valida y congela una definición, devolviéndola con su huella inmutable. */
export function createRubric(spec: RubricSpec): Rubric {
  const clean = validateSpec(spec);
  return deepFreeze({ ...clean, digest: rubricDigest(clean) });
}

/** Comprueba que un valor es una rúbrica íntegra y congruente con su huella. */
export function assertRubric(value: unknown): asserts value is Rubric {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EvalsError('invalid_rubric', 'la rúbrica debe ser un objeto');
  }
  const candidate = value as Record<string, unknown>;
  const clean = validateSpec(candidate);
  if (typeof candidate['digest'] !== 'string' || candidate['digest'] !== rubricDigest(clean)) {
    throw new EvalsError('rubric_mismatch', 'la huella de la rúbrica no coincide con su definición');
  }
  if (!Object.isFrozen(value)) {
    throw new EvalsError('invalid_rubric', 'la rúbrica debe estar congelada');
  }
}

/** Puntuación ponderada de una lista de niveles ya validados. */
export function weightedScore(rubric: Rubric, levels: readonly number[]): number {
  if (levels.length !== rubric.criteria.length) {
    throw new EvalsError('invalid_judge_result', 'el juez debe puntuar exactamente todos los criterios');
  }
  let totalWeight = 0;
  let weighted = 0;
  for (const [index, criterion] of rubric.criteria.entries()) {
    const level = levels[index];
    if (level === undefined) {
      throw new EvalsError('invalid_judge_result', 'falta la puntuación de un criterio');
    }
    totalWeight += criterion.weight;
    weighted += level * criterion.weight;
  }
  return weighted / totalWeight;
}
