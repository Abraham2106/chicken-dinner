// Suite de contrato de JudgePort. Todo adapter del juez (en memoria o HTTP)
// debe pasarla tal cual: describe el comportamiento observable, no el transporte.
// Los casos `boom` y `mismatch` son fallos controlados configurados en cada harness.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RUBRIC, EvalsError, createRubric, validateJudgeResult } from '../src/index.ts';
import type { JudgeInput, JudgePort, Rubric } from '../src/index.ts';

export interface JudgeContractHarness {
  readonly judge: JudgePort;
  cleanup(): void | Promise<void>;
}

export type JudgeContractFactory = () => JudgeContractHarness | Promise<JudgeContractHarness>;

function input(caseId: string, rubric: Rubric = DEFAULT_RUBRIC): JudgeInput {
  return {
    caseId,
    prompt: 'Explica por qué 2+2 es 4',
    output: 'Porque dos más dos suman cuatro.',
    rubric,
    rubricDigest: rubric.digest,
  };
}

async function expectCode(body: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await body();
  } catch (error) {
    assert.ok(error instanceof EvalsError, `se esperaba EvalsError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

export function runJudgeContract(adapter: string, factory: JudgeContractFactory): void {
  describe(`contrato JudgePort (${adapter})`, () => {
    const scenario = (name: string, body: (harness: JudgeContractHarness) => Promise<void>): void => {
      it(name, async () => {
        const harness = await factory();
        try {
          await body(harness);
        } finally {
          await harness.cleanup();
        }
      });
    };

    scenario('devuelve un resultado válido para la rúbrica fija', async ({ judge }) => {
      const result = await judge.judge(input('valido'));
      const validated = validateJudgeResult(result, DEFAULT_RUBRIC);
      assert.equal(validated.rubricDigest, DEFAULT_RUBRIC.digest);
      assert.equal(validated.scores.length, DEFAULT_RUBRIC.criteria.length);
      assert.ok(validated.scores.every((score) => score.level >= 0 && score.level <= 3));
    });

    scenario('es estable entre dos llamadas con la misma entrada', async ({ judge }) => {
      const first = await judge.judge(input('estable'));
      const second = await judge.judge(input('estable'));
      assert.deepEqual(second, first);
    });

    scenario('acepta otra rúbrica válida sin reutilizar la huella anterior', async ({ judge }) => {
      const changed = createRubric({
        id: DEFAULT_RUBRIC.id,
        version: 2,
        passScore: 2,
        criteria: DEFAULT_RUBRIC.criteria,
      });
      assert.notEqual(changed.digest, DEFAULT_RUBRIC.digest);
      const result = await judge.judge(input('otra-rubrica', changed));
      assert.equal(result.rubricDigest, changed.digest);
      assert.equal(validateJudgeResult(result, changed).scores.length, changed.criteria.length);
    });

    scenario('propaga un error del juez como judge_failed', async ({ judge }) => {
      await expectCode(() => Promise.resolve(judge.judge(input('boom'))), 'judge_failed');
    });

    scenario('rechaza una huella alterada como rubric_mismatch', async ({ judge }) => {
      await expectCode(() => Promise.resolve(judge.judge(input('mismatch'))), 'rubric_mismatch');
    });
  });
}
