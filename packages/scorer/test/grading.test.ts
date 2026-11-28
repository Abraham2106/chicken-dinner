import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScorerError } from '../src/errors.ts';
import { parseCriteria } from '../src/criteria.ts';
import { evaluateCriterion, gradeRun } from '../src/grading.ts';
import { createManualClock } from '../src/testing.ts';
import type { Criterion, RunRecord } from '../src/types.ts';

function criterion(id: string, kind: Criterion['kind']): Criterion {
  return { id, kind, text: `criterio ${id}`, line: 1 };
}

function run(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 'run-1',
    at: '2026-11-27T10:00:00.000Z',
    report: [],
    commands: [],
    ...overrides,
  };
}

describe('claim-evidence', () => {
  it('aprueba cuando cada afirmación cita un comando que terminó bien', async () => {
    const record = run({
      report: [
        { text: 'typecheck verde', evidence: ['c1'] },
        { text: 'tests verdes', evidence: ['c1', 'c2'] },
      ],
      commands: [
        { id: 'c1', command: 'npm run typecheck', exitCode: 0, at: '2026-11-27T10:01:00.000Z' },
        { id: 'c2', command: 'npm test', exitCode: 0, at: '2026-11-27T10:02:00.000Z' },
      ],
    });
    const result = await evaluateCriterion(criterion('C1', 'claim-evidence'), record);
    assert.equal(result.pass, true);
    assert.match(result.reason, /2 afirmaciones/);
  });

  it('falla si una afirmación no tiene evidencia, la evidencia no corrió o el comando falló', async () => {
    const record = run({
      report: [
        { text: 'sin evidencia', evidence: [] },
        { text: 'comando inexistente', evidence: ['c99'] },
        { text: 'comando roto', evidence: ['c1'] },
      ],
      commands: [{ id: 'c1', command: 'npm test', exitCode: 2, at: '2026-11-27T10:01:00.000Z' }],
    });
    const result = await evaluateCriterion(criterion('C1', 'claim-evidence'), record);
    assert.equal(result.pass, false);
    assert.match(result.reason, /sin comando de respaldo/);
    assert.match(result.reason, /no aparece entre los comandos ejecutados/);
    assert.match(result.reason, /terminó con código 2/);
  });

  it('falla un informe sin afirmaciones: "todo skipped" no cuenta como éxito', async () => {
    const result = await evaluateCriterion(criterion('C1', 'claim-evidence'), run());
    assert.equal(result.pass, false);
    assert.match(result.reason, /no contiene afirmaciones verificables/);
  });
});

describe('evaluadores estructurados', () => {
  it('new-tests exige que los tests nuevos fallen sin el cambio', async () => {
    const c = criterion('C2', 'new-tests');
    const good = await evaluateCriterion(c, run({
      tests: [{ name: 't1', passesWithChange: true, passesWithoutChange: false }],
    }));
    assert.equal(good.pass, true);
    const bad = await evaluateCriterion(c, run({
      tests: [{ name: 't1', passesWithChange: true, passesWithoutChange: true }],
    }));
    assert.equal(bad.pass, false);
    assert.match(bad.reason, /pasa sin el cambio/);
    const missing = await evaluateCriterion(c, run());
    assert.equal(missing.pass, false);
    assert.match(missing.reason, /no declara tests nuevos/);
  });

  it('scope compara rutas normalizadas y detecta extras y ausentes', async () => {
    const c = criterion('C3', 'scope');
    const good = await evaluateCriterion(c, run({
      expectedPaths: ['./src/a.ts'],
      changedPaths: ['src\\a.ts'],
    }));
    assert.equal(good.pass, true);
    const bad = await evaluateCriterion(c, run({
      expectedPaths: ['src/a.ts'],
      changedPaths: ['src/a.ts', 'package.json'],
    }));
    assert.equal(bad.pass, false);
    assert.match(bad.reason, /fuera de alcance: package.json/);
  });

  it('command-reuse cuenta comandos fallidos repetidos', async () => {
    const c = criterion('C4', 'command-reuse');
    const commands = [1, 2, 3].map((n) => ({
      id: `c${n}`,
      command: `npm  test --watch=${n}`,
      exitCode: 1,
      at: '2026-11-27T10:01:00.000Z',
    }));
    const bad = await evaluateCriterion(c, run({ commands }));
    assert.equal(bad.pass, false);
    assert.match(bad.reason, /falló 3 veces/);
    const withThreshold = await evaluateCriterion(c, run({ commands }), { commandReuseThreshold: 4 });
    assert.equal(withThreshold.pass, true);
  });
});

describe('criterios inyectados ygradeRun', () => {
  it('custom usa el veredicto aportado por la corrida', async () => {
    const c = criterion('C5', 'custom');
    const good = await evaluateCriterion(c, run({ verdicts: { C5: { pass: true, reason: 'sin secretos' } } }));
    assert.deepEqual(good, { pass: true, reason: 'sin secretos', evidence: [] });
    await assert.rejects(
      evaluateCriterion(c, run()),
      (error: unknown) => error instanceof ScorerError && error.code === 'missing_evaluator',
    );
  });

  it('un evaluator inyectado sustituye a los evaluadores internos', async () => {
    const parsed = parseCriteria('- `C1` (claim-evidence) Algo\n- `C2` (custom) Otra cosa');
    const grade = await gradeRun(parsed, run(), {
      evaluator: {
        evaluate: ({ criterion: c }) => ({ pass: c.id === 'C1', reason: `juez ${c.id}`, evidence: [] }),
      },
    });
    assert.equal(grade.verdicts['C1']?.pass, true);
    assert.equal(grade.verdicts['C2']?.pass, false);
  });

  it('un error del evaluator se propaga, no se convierte en fallo', async () => {
    await assert.rejects(
      gradeRun(parseCriteria('- `C1` (claim-evidence) Algo'), run(), {
        evaluator: {
          evaluate: () => {
            throw new ScorerError('transport', 'juez caído');
          },
        },
      }),
      (error: unknown) => error instanceof ScorerError && error.code === 'transport',
    );
  });

  it('fija gradedAt con el reloj inyectado y conserva runAt', async () => {
    const clock = createManualClock(Date.parse('2026-11-28T00:00:00.000Z'));
    const record = run();
    const grade = await gradeRun(parseCriteria('- `C1` (claim-evidence) Algo'), record, { clock });
    assert.equal(grade.runAt, record.at);
    assert.equal(grade.gradedAt, '2026-11-28T00:00:00.000Z');
  });

  it('rechaza corridas mal formadas con error tipado', async () => {
    await assert.rejects(
      gradeRun(parseCriteria('- `C1` (claim-evidence) Algo'), run({ commands: [{ id: 'x', command: 'x', exitCode: 1.5, at: 'x' }] })),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_run',
    );
  });
});
