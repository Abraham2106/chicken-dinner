// Rúbrica fija: inmutabilidad, huella, validación de la definición y del juicio.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_RUBRIC,
  EvalsError,
  assertRubric,
  createRubric,
  rubricDigest,
  validateJudgeResult,
  weightedScore,
} from '../src/index.ts';
import type { JudgeResult, Rubric, RubricLevel } from '../src/index.ts';

function levels(): readonly RubricLevel[] {
  const first = DEFAULT_RUBRIC.criteria[0];
  assert.ok(first);
  return first.levels;
}

function spec(overrides: Partial<{ id: string; version: number; passScore: number }> = {}) {
  return {
    id: overrides.id ?? 'prueba',
    version: overrides.version ?? 1,
    passScore: overrides.passScore ?? 2,
    criteria: [
      { id: 'a', weight: 1, description: 'Criterio A', levels: levels() },
      { id: 'b', weight: 1, description: 'Criterio B', levels: levels() },
    ],
  };
}

function perfect(): JudgeResult {
  return {
    rubricDigest: DEFAULT_RUBRIC.digest,
    scores: DEFAULT_RUBRIC.criteria.map((criterion) => ({ criterionId: criterion.id, level: 3 })),
  };
}

test('DEFAULT_RUBRIC está congelada en profundidad', () => {
  assert.equal(Object.isFrozen(DEFAULT_RUBRIC), true);
  assert.equal(Object.isFrozen(DEFAULT_RUBRIC.criteria), true);
  const first = DEFAULT_RUBRIC.criteria[0];
  assert.ok(first);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.levels), true);
  assert.match(DEFAULT_RUBRIC.digest, /^[0-9a-f]{64}$/);
  assert.throws(
    () => {
      (DEFAULT_RUBRIC as unknown as Record<string, unknown>)['id'] = 'modificada';
    },
    TypeError,
  );
});

test('createRubric es determinista y la huella cambia con la definición', () => {
  const a = createRubric(spec());
  const b = createRubric(spec());
  assert.equal(a.digest, b.digest);
  assert.equal(a.digest, rubricDigest(spec()));
  assert.notEqual(a.digest, createRubric(spec({ passScore: 1 })).digest);
  assert.notEqual(a.digest, createRubric(spec({ version: 2 })).digest);
  assert.equal(Object.isFrozen(a), true);
});

test('createRubric rechaza definiciones inválidas', () => {
  assert.throws(
    () => createRubric({ ...spec(), criteria: [...spec().criteria, spec().criteria[0]!] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_rubric',
  );
  assert.throws(
    () => createRubric({ ...spec(), passScore: 99 }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_rubric',
  );
  assert.throws(
    () => createRubric({ ...spec(), criteria: [{ ...spec().criteria[0]!, weight: 0 }, spec().criteria[1]!] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_rubric',
  );
  const unordered = [...levels()].reverse();
  assert.throws(
    () => createRubric({ ...spec(), criteria: [{ ...spec().criteria[0]!, levels: unordered }, spec().criteria[1]!] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_rubric',
  );
});

test('assertRubric detecta huella alterada y objeto sin congelar', () => {
  assert.doesNotThrow(() => assertRubric(DEFAULT_RUBRIC));
  assert.throws(
    () => assertRubric({ ...DEFAULT_RUBRIC, digest: '0'.repeat(64) }),
    (error: unknown) => error instanceof EvalsError && error.code === 'rubric_mismatch',
  );
  assert.throws(
    () => assertRubric({ ...DEFAULT_RUBRIC }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_rubric',
  );
});

test('weightedScore aplica los pesos de la rúbrica integrada', () => {
  assert.equal(weightedScore(DEFAULT_RUBRIC, [3, 2, 2, 1]), 2.25);
  assert.equal(weightedScore(DEFAULT_RUBRIC, [3, 3, 3, 3]), 3);
  assert.throws(
    () => weightedScore(DEFAULT_RUBRIC, [3, 3]),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
});

test('validateJudgeResult normaliza y congela un resultado correcto', () => {
  const validated = validateJudgeResult(perfect(), DEFAULT_RUBRIC);
  assert.equal(validated.rubricDigest, DEFAULT_RUBRIC.digest);
  assert.equal(validated.scores.length, 4);
  assert.equal(Object.isFrozen(validated), true);
});

test('validateJudgeResult rechaza huella, criterios y niveles incorrectos', () => {
  const wrongDigest: JudgeResult = { ...perfect(), rubricDigest: 'f'.repeat(64) };
  assert.throws(
    () => validateJudgeResult(wrongDigest, DEFAULT_RUBRIC),
    (error: unknown) => error instanceof EvalsError && error.code === 'rubric_mismatch',
  );
  assert.throws(
    () => validateJudgeResult({ ...perfect(), scores: [] }, DEFAULT_RUBRIC),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
  assert.throws(
    () => validateJudgeResult({ ...perfect(), scores: [{ criterionId: 'fantasma', level: 3 }] }, DEFAULT_RUBRIC),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
  const duplicated = perfect().scores;
  assert.throws(
    () => validateJudgeResult({ ...perfect(), scores: [duplicated[0]!, duplicated[0]!, duplicated[2]!, duplicated[3]!] }, DEFAULT_RUBRIC),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
  assert.throws(
    () => validateJudgeResult({ ...perfect(), scores: [{ criterionId: 'correccion', level: 7 }, ...perfect().scores.slice(1)] }, DEFAULT_RUBRIC),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
  assert.throws(
    () => validateJudgeResult({ ...perfect(), rationale: 42 }, DEFAULT_RUBRIC as Rubric),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_judge_result',
  );
});
