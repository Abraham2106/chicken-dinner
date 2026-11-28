// Juez con rúbrica fija. El resultado del juez se valida contra la huella de la
// rúbrica y contra los niveles anclados de cada criterio. Cualquier error de la
// API del juez se lanza como error tipado: nunca se transforma en un "no" ni en
// una lista vacía de puntuaciones.

import { asEvalsError, EvalsError } from './errors.ts';
import { assertRubric, weightedScore } from './rubric.ts';
import type { JudgeInput, JudgePort, JudgeResult, JudgeVerdict, Rubric } from './types.ts';
import { deepFreeze, isRecord, requireFinite, requireNonEmpty } from './util.ts';

/** Valida estrictamente un resultado del juez y lo devuelve normalizado. */
export function validateJudgeResult(value: unknown, rubric: Rubric): JudgeResult {
  assertRubric(rubric);
  if (!isRecord(value)) {
    throw new EvalsError('invalid_judge_result', 'el juez debe devolver un objeto');
  }
  if (value['rubricDigest'] !== rubric.digest) {
    throw new EvalsError('rubric_mismatch', 'el juez no devolvió la huella de la rúbrica fija');
  }
  if (!Array.isArray(value['scores'])) {
    throw new EvalsError('invalid_judge_result', 'el juez debe devolver una lista de puntuaciones');
  }
  const rawScores = value['scores'];
  if (rawScores.length !== rubric.criteria.length) {
    throw new EvalsError('invalid_judge_result', 'el juez debe puntuar exactamente los criterios de la rúbrica');
  }
  const seen = new Set<string>();
  const scores = rawScores.map((raw, index) => {
    if (!isRecord(raw)) {
      throw new EvalsError('invalid_judge_result', `scores[${index}] debe ser un objeto`);
    }
    const criterionId = requireNonEmpty(raw['criterionId'], `scores[${index}].criterionId`);
    const level = requireFinite(raw['level'], `scores[${index}].level`);
    if (seen.has(criterionId)) {
      throw new EvalsError('invalid_judge_result', `criterio duplicado: ${criterionId}`);
    }
    seen.add(criterionId);
    const criterion = rubric.criteria.find((item) => item.id === criterionId);
    if (criterion === undefined) {
      throw new EvalsError('invalid_judge_result', `criterio desconocido: ${criterionId}`);
    }
    if (!criterion.levels.some((item) => item.score === level)) {
      throw new EvalsError('invalid_judge_result', `nivel no permitido para ${criterionId}`);
    }
    return { criterionId, level };
  });
  for (const criterion of rubric.criteria) {
    if (!seen.has(criterion.id)) {
      throw new EvalsError('invalid_judge_result', `falta la puntuación de ${criterion.id}`);
    }
  }
  const rationale = value['rationale'];
  if (rationale !== undefined && typeof rationale !== 'string') {
    throw new EvalsError('invalid_judge_result', 'rationale debe ser una cadena');
  }
  return deepFreeze({ rubricDigest: rubric.digest, scores, ...(rationale === undefined ? {} : { rationale }) });
}

/**
 * Ejecuta el juez. `input` contiene únicamente caseId, prompt, output, rúbrica
 * y su huella: los campos sellados del caso nunca llegan hasta aquí.
 */
export async function evaluateJudge(
  judge: JudgePort,
  rubric: Rubric,
  input: { readonly caseId: string; readonly prompt: string; readonly output: string },
): Promise<JudgeVerdict> {
  assertRubric(rubric);
  const judgeInput: JudgeInput = {
    caseId: requireNonEmpty(input.caseId, 'caseId'),
    prompt: requireNonEmpty(input.prompt, 'prompt'),
    output: input.output,
    rubric,
    rubricDigest: rubric.digest,
  };
  let result: JudgeResult;
  try {
    result = validateJudgeResult(await judge.judge(judgeInput), rubric);
  } catch (cause) {
    throw asEvalsError(cause, 'judge_failed', 'fallo al obtener el dictamen del juez');
  }
  const levels = rubric.criteria.map((criterion) => {
    const found = result.scores.find((score) => score.criterionId === criterion.id);
    if (found === undefined) {
      throw new EvalsError('invalid_judge_result', `falta la puntuación de ${criterion.id}`);
    }
    return found.level;
  });
  const score = weightedScore(rubric, levels);
  const detail = `puntuación ${score.toFixed(3)} (umbral ${rubric.passScore})`;
  return score >= rubric.passScore
    ? { outcome: 'pass', score, labels: [], detail }
    : { outcome: 'fail', score, labels: ['judge_below_threshold'], detail };
}
