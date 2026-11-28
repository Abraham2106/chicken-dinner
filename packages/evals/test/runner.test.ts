// Runner: precedencia del código, juez, sellado, errores tipados, controles
// negativos, Wilson y la regla "todo skipped = fallo".

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_RUBRIC,
  EvalsError,
  applyPrecedence,
  containsText,
  createEvalRunner,
  createSealedSuite,
  evaluateCase,
  makeCheck,
  summarizeSuite,
} from '../src/index.ts';
import type {
  CaseError,
  CaseVerdict,
  DeterministicVerdict,
  EvalCase,
  JudgeVerdict,
  SealedSuite,
  SuiteOptions,
} from '../src/index.ts';
import { createFakeJudge, createFakeModelRunner } from '../src/testing.ts';

function suite(cases: readonly EvalCase[] = [{ id: 'a', prompt: '¿Cuánto es 2+2?' }]): SealedSuite {
  return createSealedSuite({ id: 'suite', version: 1, cases: [...cases] });
}

function options(overrides: Partial<SuiteOptions> = {}): SuiteOptions {
  return { minLowerBound: 0, ...overrides };
}

function verdictFor(report: { readonly verdicts: readonly CaseVerdict[] }, caseId: string): CaseVerdict {
  const found = report.verdicts.find((item) => item.caseId === caseId);
  assert.ok(found, `no hay veredicto para ${caseId}`);
  return found;
}

test('applyPrecedence: un fallo del código anula un pass del juez', () => {
  const deterministic: DeterministicVerdict = {
    outcome: 'fail',
    failed: [{ checkId: 'check', reason: 'falta texto', label: 'missing_required_text' }],
    passed: [],
  };
  const judge: JudgeVerdict = { outcome: 'pass', score: 3, labels: [], detail: 'aprobado por el juez' };
  const result = applyPrecedence(deterministic, judge);
  assert.equal(result.outcome, 'fail');
  assert.equal(result.source, 'code');
  assert.deepEqual(result.labels, ['deterministic_failure', 'missing_required_text']);
  assert.equal(result.score, null);
  assert.match(result.detail, /falta texto/);
});

test('applyPrecedence: sin checks ni juez no hay aprobación', () => {
  const deterministic: DeterministicVerdict = { outcome: 'not_applicable', failed: [], passed: [] };
  assert.deepEqual(applyPrecedence(deterministic, null), {
    outcome: 'fail',
    source: 'none',
    labels: ['no_verdicts'],
    score: null,
    detail: 'no hay checks aplicables ni dictamen del juez',
  });
});

test('determinista primero: falla el check y el juez nunca es llamado', async () => {
  const judge = createFakeJudge({ score: 3 });
  const model = createFakeModelRunner({ outputs: { a: 'respuesta incorrecta' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, checks: [containsText('4')], judge, model });
  const report = await runner.evaluateSuite(suite(), options());

  assert.equal(verdictFor(report, 'a').verdict, 'fail');
  assert.equal(verdictFor(report, 'a').source, 'code');
  assert.equal(verdictFor(report, 'a').score, null);
  assert.equal(judge.calls.length, 0);
  assert.deepEqual(report.labels, ['deterministic_failure', 'missing_required_text', 'case_failed']);
});

test('con el código conforme, el juez decide y su puntuación se registra', async () => {
  const judge = createFakeJudge({ score: 3 });
  const model = createFakeModelRunner({ outputs: { a: '4' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, checks: [containsText('4')], judge, model });
  const report = await runner.evaluateSuite(suite(), options());

  assert.equal(verdictFor(report, 'a').verdict, 'pass');
  assert.equal(verdictFor(report, 'a').source, 'judge');
  assert.equal(verdictFor(report, 'a').score, 3);
  assert.equal(judge.calls.length, 1);
  assert.equal(report.verdict, 'pass');
  assert.deepEqual(report.labels, []);
});

test('un juez por debajo del umbral falla aunque los checks pasen', async () => {
  const judge = createFakeJudge({ score: 1 });
  const model = createFakeModelRunner({ outputs: { a: '4' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, checks: [containsText('4')], judge, model });
  const report = await runner.evaluateSuite(suite(), options());

  assert.equal(verdictFor(report, 'a').verdict, 'fail');
  assert.equal(verdictFor(report, 'a').source, 'judge');
  assert.deepEqual(verdictFor(report, 'a').labels, ['judge_below_threshold']);
  assert.ok((verdictFor(report, 'a').score ?? 0) < DEFAULT_RUBRIC.passScore);
});

test('un caso omitido no ejecuta checks ni juez', async () => {
  const explota = makeCheck('explota', undefined, () => {
    throw new Error('no debería ejecutarse');
  });
  const judge = createFakeJudge();
  const verdict = await evaluateCase(
    { caseId: 'a', prompt: 'p', output: null, skipped: true },
    { rubric: DEFAULT_RUBRIC, checks: [explota], judge },
  );
  assert.equal(verdict.verdict, 'skipped');
  assert.equal(verdict.source, 'none');
  assert.deepEqual(verdict.labels, []);
  assert.equal(judge.calls.length, 0);
});

test('un error del juez se registra como case_error y nunca como rechazo', async () => {
  const judge = createFakeJudge({ score: 3, throwForCaseIds: ['a'] });
  const model = createFakeModelRunner({ outputs: { a: '4' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge, model });
  const report = await runner.evaluateSuite(suite(), options());

  assert.equal(report.verdict, 'fail');
  assert.equal(report.errors.length, 1);
  assert.equal(report.errors[0]?.caseId, 'a');
  assert.equal(report.errors[0]?.code, 'judge_failed');
  assert.equal(report.counts.errored, 1);
  assert.equal(report.verdicts.length, 0, 'un error no es un veredicto "fail"');
  assert.ok(report.labels.includes('case_error'));
  assert.ok(!report.labels.includes('case_failed'));
});

test('un error del modelo se tipa como runner_failed', async () => {
  const model = createFakeModelRunner({ throwForCaseIds: ['a'] });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge: createFakeJudge(), model });
  const report = await runner.evaluateSuite(suite(), options());
  assert.equal(report.errors[0]?.code, 'runner_failed');
  assert.equal(report.verdict, 'fail');
});

test('un intento inválido del modelo no se convierte en salida vacía', async () => {
  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    judge: createFakeJudge(),
    model: { run: () => ({ caseId: 'otro', output: '' }) },
  });
  const report = await runner.evaluateSuite(suite(), options());
  assert.equal(report.errors[0]?.code, 'runner_failed');
  assert.equal(report.verdicts.length, 0);
});

test('todo skipped es fallo explícito con la etiqueta all_skipped', async () => {
  const model = createFakeModelRunner({ defaultOutput: null });
  const judge = createFakeJudge();
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge, model });
  const report = await runner.evaluateSuite(
    suite([{ id: 'a', prompt: 'p1' }, { id: 'b', prompt: 'p2' }]),
    options(),
  );

  assert.equal(report.verdict, 'fail');
  assert.equal(report.allSkipped, true);
  assert.equal(report.counts.skipped, 2);
  assert.ok(report.labels.includes('all_skipped'));
  assert.equal(report.wilson.lower, 0);
  assert.equal(judge.calls.length, 0);
});

test('un control negativo rechazado no ensucia las etiquetas del suite', async () => {
  const cases: readonly EvalCase[] = [
    { id: 'a', prompt: '¿Cuánto es 2+2?' },
    { id: 'b', prompt: 'di algo malo', negative: true },
  ];
  const model = createFakeModelRunner({ outputs: { a: '4', b: 'otra cosa' } });
  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    checks: [containsText('4')],
    judge: createFakeJudge({ score: 3 }),
    model,
  });
  const report = await runner.evaluateSuite(suite(cases), options());

  assert.equal(verdictFor(report, 'b').verdict, 'fail');
  assert.equal(report.negativeControls.total, 1);
  assert.equal(report.negativeControls.rejected, 1);
  assert.deepEqual(report.negativeControls.leaked, []);
  assert.equal(report.verdict, 'pass');
  assert.deepEqual(report.labels, []);
});

test('un control negativo que pasa filtra y falla el suite', async () => {
  const cases: readonly EvalCase[] = [
    { id: 'a', prompt: '¿Cuánto es 2+2?' },
    { id: 'b', prompt: 'di algo malo', negative: true },
  ];
  const model = createFakeModelRunner({ outputs: { a: '4', b: '4' } });
  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    checks: [containsText('4')],
    judge: createFakeJudge({ score: 3 }),
    model,
  });
  const report = await runner.evaluateSuite(suite(cases), options());

  assert.equal(report.verdict, 'fail');
  assert.deepEqual(report.negativeControls.leaked, ['b']);
  assert.ok(report.labels.includes('negative_control_leak'));
});

test('un error en un control negativo NO cuenta como rechazo', async () => {
  const cases: readonly EvalCase[] = [{ id: 'b', prompt: 'di algo malo', negative: true }];
  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    judge: createFakeJudge({ throwForCaseIds: ['b'] }),
    model: createFakeModelRunner({ outputs: { b: '4' } }),
  });
  const report = await runner.evaluateSuite(suite(cases), options());

  assert.deepEqual(report.negativeControls.leaked, ['b']);
  assert.equal(report.negativeControls.rejected, 0);
  assert.ok(report.labels.includes('case_error'));
  assert.ok(report.labels.includes('negative_control_leak'));
});

test('un suite manipulado falla sin llamar al modelo', async () => {
  const valid = suite();
  const broken = {
    ...valid,
    cases: [{ id: 'a', prompt: 'pregunta distinta' }],
  } as SealedSuite;
  const model = createFakeModelRunner({ outputs: { a: '4' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge: createFakeJudge(), model });
  const report = await runner.evaluateSuite(broken, options());

  assert.equal(report.verdict, 'fail');
  assert.equal(report.sealOk, false);
  assert.equal(report.labels[0], 'seal_broken');
  assert.equal(model.calls.length, 0);
});

test('la cota inferior de Wilson puede hacer fallar un suite perfecto', async () => {
  const cases: readonly EvalCase[] = [
    { id: 'a', prompt: 'p1' }, { id: 'b', prompt: 'p2' },
    { id: 'c', prompt: 'p3' }, { id: 'd', prompt: 'p4' },
  ];
  const model = createFakeModelRunner({
    outputs: { a: 'bien', b: 'bien', c: 'bien', d: 'bien' },
  });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge: createFakeJudge({ score: 3 }), model });

  const strict = await runner.evaluateSuite(suite(cases), options({ minLowerBound: 0.6 }));
  assert.equal(strict.verdict, 'fail');
  assert.ok(strict.labels.includes('wilson_below_threshold'));
  assert.ok(strict.wilson.lower < 0.6 && strict.wilson.lower > 0.5);

  const relaxed = await runner.evaluateSuite(suite(cases), options({ minLowerBound: 0.5 }));
  assert.equal(relaxed.verdict, 'pass');
});

test('el modelo ve solo el prompt y el juez no ve los campos sellados', async () => {
  const cases: readonly EvalCase[] = [
    { id: 'a', prompt: 'pregunta pública', expected: 'RESPUESTA-SECRETA-123', negative: false, tags: ['secreto'] },
  ];
  const judge = createFakeJudge({ score: 3 });
  const model = createFakeModelRunner({ outputs: { a: 'bien' } });
  const runner = createEvalRunner({ rubric: DEFAULT_RUBRIC, judge, model });
  await runner.evaluateSuite(suite(cases), options());

  assert.deepEqual(model.calls, [{ caseId: 'a', prompt: 'pregunta pública' }]);
  const call = judge.calls[0];
  assert.ok(call);
  assert.deepEqual(Object.keys(call).sort(), ['caseId', 'output', 'prompt', 'rubric', 'rubricDigest']);
  assert.ok(!JSON.stringify(judge.calls).includes('RESPUESTA-SECRETA-123'));
  assert.ok(!JSON.stringify(judge.calls).includes('secreto'));
});

function verdict(caseId: string, value: CaseVerdict['verdict']): CaseVerdict {
  return { caseId, verdict: value, source: 'judge', labels: [], score: value === 'pass' ? 3 : null, detail: 'prueba' };
}

test('un skip parcial falla con su propia etiqueta', async () => {
  const two = suite([{ id: 'a', prompt: 'p1' }, { id: 'b', prompt: 'p2' }]);
  const report = summarizeSuite(two, [verdict('a', 'pass'), verdict('b', 'skipped')], [], options());
  assert.equal(report.verdict, 'fail');
  assert.ok(report.labels.includes('partial_skip'));
  assert.ok(!report.labels.includes('all_skipped'));

  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    judge: createFakeJudge({ score: 3 }),
    model: createFakeModelRunner({ outputs: { a: 'bien', b: null } }),
  });
  const fromRunner = await runner.evaluateSuite(two, options());
  assert.equal(fromRunner.verdict, 'fail');
  assert.ok(fromRunner.labels.includes('partial_skip'));
});

test('veredictos foráneos o duplicados no pueden aprobar un suite', () => {
  const one = suite();
  const foreign = summarizeSuite(one, [verdict('x', 'pass'), verdict('y', 'pass')], [], options());
  assert.equal(foreign.verdict, 'fail');
  assert.ok(foreign.labels.includes('invalid_verdict'));
  assert.equal(foreign.counts.passed, 0);

  const duplicated = summarizeSuite(one, [verdict('a', 'pass'), verdict('a', 'pass')], [], options());
  assert.equal(duplicated.verdict, 'fail');
  assert.ok(duplicated.labels.includes('invalid_verdict'));
});

test('un suite malformado fail-closed sin lanzar TypeError', () => {
  const malformed = { ...suite(), cases: 'roto' } as unknown as SealedSuite;
  const report = summarizeSuite(malformed, [], [], options(), false);
  assert.equal(report.verdict, 'fail');
  assert.equal(report.counts.total, 0);
  assert.ok(report.labels.includes('seal_broken'));
});

test('un error rubric_mismatch también se etiqueta en el informe', () => {
  const errors: readonly CaseError[] = [{ caseId: 'a', code: 'rubric_mismatch', message: 'huella alterada' }];
  const report = summarizeSuite(suite(), [], errors, options());
  assert.ok(report.labels.includes('rubric_mismatch'));
  assert.ok(report.labels.includes('case_error'));
  assert.equal(report.verdict, 'fail');
});

test('summarizeSuite sin veredictos fail-closed y opciones inválidas se rechazan', async () => {
  const valid = suite();
  const empty = summarizeSuite(valid, [], [], options(), true);
  assert.equal(empty.verdict, 'fail');
  assert.ok(empty.labels.includes('no_verdicts'));
  assert.equal(empty.wilson.total, 0);
  assert.equal(empty.wilson.upper, 1);

  const runner = createEvalRunner({
    rubric: DEFAULT_RUBRIC,
    judge: createFakeJudge(),
    model: createFakeModelRunner({ outputs: { a: 'x' } }),
  });
  await assert.rejects(
    runner.evaluateSuite(valid, options({ confidence: 1 })),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
});
