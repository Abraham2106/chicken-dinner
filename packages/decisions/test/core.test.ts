import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DecisionError,
  DEFAULT_THRESHOLDS,
  RISK_THRESHOLDS,
  TraceBuilder,
  VERDICT_LABELS,
  answeredProbability,
  choiceProbability,
  classifyProbability,
  compoundScore,
  describeAnswer,
  effectivePolicy,
  emptyTrace,
  evaluateTruthTable,
  fanOut,
  formatDecision,
  isAnswered,
  isDecisionError,
  isUnavailable,
  isVerdictLabel,
  probabilityOf,
  renderTrace,
  thresholdsFor,
  verdictFromAnswer,
} from '../src/index.ts';
import type {
  Answer,
  ChoiceAnswer,
  JudgmentResult,
  NoulAnswer,
  NoulQuestion,
  Risk,
  ScoreAnswer,
  Trace,
  VerdictLabel,
} from '../src/index.ts';
import {
  answersFrom,
  choiceResult,
  fakeDecider,
  noulResult,
  scoreResult,
  scriptedDecider,
  skippedResult,
  unknownResult,
} from '../src/testing.ts';

const noulQuestion: NoulQuestion = { kind: 'noul', instructions: '¿Aplica?' };

function codeLabels(trace: Trace): readonly string[] {
  return trace.entries.flatMap((entry) => (entry.kind === 'code' ? [entry.label] : []));
}

function judgmentValues(trace: Trace): readonly number[] {
  return trace.entries.flatMap((entry) => (entry.kind === 'judgment' ? [entry.value] : []));
}

function decisionErrorFrom(run: () => unknown): DecisionError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof DecisionError);
    return error;
  }
  assert.fail('esperaba un DecisionError');
}

async function rejectedDecisionError(run: () => Promise<unknown>): Promise<DecisionError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof DecisionError);
    return error;
  }
  assert.fail('esperaba un DecisionError');
}

function okScore(result: ReturnType<typeof compoundScore>): { score: number; used: readonly string[] } {
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') assert.fail('esperaba ok');
  return result;
}

function missingSignals(result: ReturnType<typeof compoundScore>): readonly string[] {
  assert.equal(result.status, 'unavailable');
  if (result.status !== 'unavailable') assert.fail('esperaba unavailable');
  return result.reasons;
}

function answeredChoice<K extends string>(result: JudgmentResult<ChoiceAnswer<K>>): ChoiceAnswer<K> {
  assert.equal(result.status, 'answered');
  if (result.status !== 'answered') assert.fail('esperaba answered');
  return result.answer;
}

function answeredNoul(result: JudgmentResult<NoulAnswer>): NoulAnswer {
  assert.equal(result.status, 'answered');
  if (result.status !== 'answered') assert.fail('esperaba answered');
  return result.answer;
}

function answeredScore(result: JudgmentResult<ScoreAnswer>): ScoreAnswer {
  assert.equal(result.status, 'answered');
  if (result.status !== 'answered') assert.fail('esperaba answered');
  return result.answer;
}

describe('umbrales y bandas', () => {
  it('expone umbrales por defecto y por riesgo', () => {
    assert.deepEqual(DEFAULT_THRESHOLDS, { yes: 0.7, no: 0.3 });
    assert.deepEqual(RISK_THRESHOLDS, {
      low: { yes: 0.6, no: 0.4 },
      medium: { yes: 0.7, no: 0.3 },
      high: { yes: 0.85, no: 0.15 },
      critical: { yes: 0.95, no: 0.05 },
    });
    assert.ok(RISK_THRESHOLDS.low.yes < RISK_THRESHOLDS.high.yes);
    assert.ok(RISK_THRESHOLDS.low.no > RISK_THRESHOLDS.high.no);
  });

  it('thresholdsFor aplica el riesgo y los overrides', () => {
    assert.deepEqual(thresholdsFor(), { yes: 0.7, no: 0.3 });
    assert.deepEqual(thresholdsFor('critical'), { yes: 0.95, no: 0.05 });
    assert.deepEqual(thresholdsFor('low', { yes: 0.8 }), { yes: 0.8, no: 0.4 });
    assert.deepEqual(thresholdsFor('high', { no: 0.2 }), { yes: 0.85, no: 0.2 });
  });

  it('thresholdsFor rechaza riesgo y umbrales inválidos', () => {
    assert.equal(decisionErrorFrom(() => thresholdsFor('desconocido' as Risk)).code, 'invalid_option');
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -0.1, 1.2]) {
      assert.equal(decisionErrorFrom(() => thresholdsFor('medium', { yes: bad })).code, 'invalid_option');
      assert.equal(decisionErrorFrom(() => thresholdsFor('medium', { no: bad })).code, 'invalid_option');
    }
    assert.equal(decisionErrorFrom(() => thresholdsFor('medium', { yes: 0.3, no: 0.3 })).code, 'invalid_option');
    assert.equal(decisionErrorFrom(() => thresholdsFor('medium', { yes: 0.2, no: 0.5 })).code, 'invalid_option');
  });

  it('classifyProbability usa comparaciones estrictas y deja la banda media', () => {
    assert.equal(classifyProbability(0.8, DEFAULT_THRESHOLDS), 'yes');
    assert.equal(classifyProbability(0.700001, DEFAULT_THRESHOLDS), 'yes');
    assert.equal(classifyProbability(0.7, DEFAULT_THRESHOLDS), 'middle');
    assert.equal(classifyProbability(0.5, DEFAULT_THRESHOLDS), 'middle');
    assert.equal(classifyProbability(0.3, DEFAULT_THRESHOLDS), 'middle');
    assert.equal(classifyProbability(0.299999, DEFAULT_THRESHOLDS), 'no');
    assert.equal(classifyProbability(0, DEFAULT_THRESHOLDS), 'no');
    assert.equal(classifyProbability(0.92, thresholdsFor('critical')), 'middle');
    assert.equal(classifyProbability(0.96, thresholdsFor('critical')), 'yes');
  });

  it('classifyProbability rechaza probabilidades no finitas o fuera de [0, 1]', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01, 1.01]) {
      assert.equal(decisionErrorFrom(() => classifyProbability(bad, DEFAULT_THRESHOLDS)).code, 'invalid_option');
    }
  });
});

describe('lectura estricta de juicios', () => {
  it('probabilityOf lee noul, choice y score', () => {
    assert.equal(probabilityOf(answeredNoul(noulResult('a', 0.9))), 0.9);
    assert.equal(answeredProbability(noulResult('a', 0.42)), 0.42);
    assert.equal(answeredProbability(scoreResult('a', 17)), 17);
    assert.equal(answeredProbability(choiceResult('a', 'hold', 0.6)), 0.6);
    assert.equal(describeAnswer(answeredNoul(noulResult('a', 0.9))), 'noul');
    assert.equal(describeAnswer(answeredChoice(choiceResult('a', 'hold', 0.6))), 'choice=hold');
    assert.equal(describeAnswer(answeredScore(scoreResult('a', 17))), 'score=17');
  });

  it('choiceProbability prefiere la probabilidad de la opción elegida', () => {
    const answer = answeredChoice(choiceResult<'hold' | 'ship'>('a', 'hold', 0.9, { hold: 0.55, ship: 0.45 }));
    assert.equal(choiceProbability(answer), 0.55);
    assert.equal(answeredProbability(choiceResult<'hold' | 'ship'>('a', 'hold', 0.9, { hold: 0.55, ship: 0.45 })), 0.55);
  });

  it('probabilityOf rechaza NaN e infinito en cualquier tipo de respuesta', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(decisionErrorFrom(() => probabilityOf({ kind: 'noul', probability: bad })).code, 'invalid_answer');
      assert.equal(decisionErrorFrom(() => probabilityOf({ kind: 'score', score: bad })).code, 'invalid_answer');
      assert.equal(
        decisionErrorFrom(() => choiceProbability({ kind: 'choice', choice: 'a', confidence: 0.5, probabilities: { a: bad } })).code,
        'invalid_answer',
      );
    }
    assert.equal(decisionErrorFrom(() => probabilityOf({ kind: 'noul', probability: 1.5 })).code, 'invalid_answer');
    assert.equal(
      decisionErrorFrom(() => answeredProbability(unknownResult('a', 'sin juicio'))).code,
      'invalid_answer',
    );
  });

  it('verdictFromAnswer exige las tres etiquetas y valores finitos', () => {
    const verdict = verdictFromAnswer(answeredChoice(choiceResult<VerdictLabel>('v', 'supported', 0.9, {
      supported: 0.9,
      unsupported: 0.07,
      declined: 0.03,
    })));
    assert.deepEqual(verdict, {
      choice: 'supported',
      confidence: 0.9,
      probabilities: { supported: 0.9, unsupported: 0.07, declined: 0.03 },
    });

    const invalidLabel = answeredChoice(choiceResult('v', 'maybe', 0.9));
    assert.equal(decisionErrorFrom(() => verdictFromAnswer(invalidLabel)).code, 'invalid_answer');

    const incomplete = answeredChoice(choiceResult<VerdictLabel>('v', 'supported', 0.9, { supported: 0.9 } as unknown as Readonly<Record<VerdictLabel, number>>));
    assert.equal(decisionErrorFrom(() => verdictFromAnswer(incomplete)).code, 'invalid_answer');

    const nanProbability = answeredChoice(choiceResult<VerdictLabel>('v', 'supported', 0.9, {
      supported: Number.NaN,
      unsupported: 0.05,
      declined: 0.05,
    }));
    assert.equal(decisionErrorFrom(() => verdictFromAnswer(nanProbability)).code, 'invalid_answer');

    const badConfidence = answeredChoice(choiceResult<VerdictLabel>('v', 'supported', Number.POSITIVE_INFINITY, {
      supported: 0.9,
      unsupported: 0.05,
      declined: 0.05,
    }));
    assert.equal(decisionErrorFrom(() => verdictFromAnswer(badConfidence)).code, 'invalid_answer');
  });
});

describe('score compuesto', () => {
  it('promedia con pesos definidos en código', () => {
    const result = okScore(compoundScore({ values: { a: 1, b: 0 }, weights: { a: 3, b: 1 } }));
    assert.equal(result.score, 0.75);
    assert.deepEqual(result.used, ['a', 'b']);
    assert.equal(okScore(compoundScore({ values: { a: 0.2, b: 0.8 }, weights: { a: 1, b: 1 } })).score, 0.5);
  });

  it('una señal ausente contamina el resultado y nunca cuenta como cero', () => {
    assert.deepEqual(missingSignals(compoundScore({ values: { a: 1 }, weights: { a: 1, b: 1 } })), ['b']);
    assert.deepEqual(
      missingSignals(compoundScore({ values: { a: 1, b: 0 }, weights: { a: 1, b: 1 }, unavailable: ['b'] })),
      ['b'],
    );
    assert.deepEqual(
      missingSignals(compoundScore({ values: {}, weights: { a: 1, b: 1, c: 1 }, unavailable: ['c', 'a'] })),
      ['a', 'b', 'c'],
    );
  });

  it('rechaza pesos y valores inválidos', () => {
    assert.equal(decisionErrorFrom(() => compoundScore({ values: {}, weights: {} })).code, 'invalid_option');
    assert.equal(decisionErrorFrom(() => compoundScore({ values: { a: 1 }, weights: { a: -1 } })).code, 'invalid_option');
    assert.equal(decisionErrorFrom(() => compoundScore({ values: { a: 1 }, weights: { a: Number.NaN } })).code, 'invalid_option');
    assert.equal(decisionErrorFrom(() => compoundScore({ values: { a: 1 }, weights: { a: 0, b: 0 } })).code, 'invalid_option');
    assert.equal(decisionErrorFrom(() => compoundScore({ values: { a: -0.1 }, weights: { a: 1 } })).code, 'invalid_answer');
    assert.equal(
      decisionErrorFrom(() => compoundScore({ values: { a: Number.POSITIVE_INFINITY }, weights: { a: 1 } })).code,
      'invalid_answer',
    );
  });
});

describe('tabla de verdad', () => {
  it('la primera fila aplicable gana y deja traza de código', () => {
    const result = evaluateTruthTable(
      [
        { label: 'alta', when: [{ kind: 'atLeast', key: 'p', value: 0.5 }], exit: 'ALTA' },
        { label: 'media', when: [{ kind: 'atLeast', key: 'p', value: 0.1 }], exit: 'MEDIA' },
        { label: 'otro', when: [], exit: 'OTRO' },
      ],
      { facts: {}, probabilities: { p: 0.8 } },
    );
    assert.equal(result.status, 'matched');
    if (result.status !== 'matched') assert.fail('esperaba matched');
    assert.equal(result.exit, 'ALTA');
    assert.equal(result.row, 'alta');
    assert.ok(codeLabels(result.trace).includes('fila elegida'));
    assert.ok(codeLabels(result.trace).some((label) => label.includes('atLeast:p')));
  });

  it('sin fila aplicable devuelve no_match', () => {
    const result = evaluateTruthTable(
      [
        { label: 'uno', when: [{ kind: 'fact', key: 'modo', equals: 'x' }], exit: 'X' },
        { label: 'dos', when: [{ kind: 'atLeast', key: 'p', value: 0.9 }], exit: 'P' },
      ],
      { facts: { modo: 'y' }, probabilities: { p: 0.2 } },
    );
    assert.equal(result.status, 'no_match');
    if (result.status !== 'no_match') assert.fail('esperaba no_match');
    assert.ok(codeLabels(result.trace).includes('sin fila aplicable'));
  });

  it('una probabilidad ausente o unavailable bloquea la tabla, nunca cae en otherwise', () => {
    const rows = [
      { label: 'bloquear', when: [{ kind: 'atMost' as const, key: 'p', value: 0.1 }], exit: 'BLOCK' },
      { label: 'aprobar', when: [{ kind: 'atLeast' as const, key: 'p', value: 0.9 }], exit: 'APPROVE' },
      { label: 'otherwise', when: [], exit: 'REVIEW' },
    ];
    const missing = evaluateTruthTable(rows, { facts: {}, probabilities: {} });
    assert.equal(missing.status, 'unavailable');
    if (missing.status !== 'unavailable') assert.fail('esperaba unavailable');
    assert.deepEqual(missing.keys, ['p']);
    assert.ok(codeLabels(missing.trace).includes('tabla bloqueada'));

    const blocked = evaluateTruthTable(rows, { facts: {}, probabilities: { p: 0.95 }, unavailable: ['p'] });
    assert.equal(blocked.status, 'unavailable');
    if (blocked.status !== 'unavailable') assert.fail('esperaba unavailable');
    assert.deepEqual(blocked.keys, ['p']);
    assert.notEqual(blocked.status, 'matched');
  });

  it('evalúa hechos y umbrales en los límites exactos', () => {
    const result = evaluateTruthTable(
      [
        {
          label: 'limites',
          when: [
            { kind: 'fact', key: 'texto', equals: 'ok' },
            { kind: 'fact', key: 'numero', equals: 7 },
            { kind: 'fact', key: 'activo', equals: true },
            { kind: 'fact', key: 'nulo', equals: null },
            { kind: 'atLeast', key: 'p', value: 0.5 },
            { kind: 'atMost', key: 'p', value: 0.5 },
          ],
          exit: 'LIMITE',
        },
      ],
      { facts: { texto: 'ok', numero: 7, activo: true, nulo: null }, probabilities: { p: 0.5 } },
    );
    assert.equal(result.status, 'matched');
    if (result.status !== 'matched') assert.fail('esperaba matched');
    assert.equal(result.exit, 'LIMITE');
  });
});

describe('fan-out', () => {
  it('hace una sola request con todas las preguntas y registra cada juicio', async () => {
    const decider = fakeDecider(() => answersFrom({
      a: noulResult('a', 0.9),
      b: choiceResult<'ship' | 'hold'>('b', 'ship', 0.6, { ship: 0.6, hold: 0.4 }),
      c: scoreResult('c', 4),
    }));
    const fan = await fanOut(
      decider,
      {
        state: { usuario: 'u' },
        questions: { a: noulQuestion, b: { kind: 'choice', instructions: 'b', criteria: { ship: 's', hold: 'h' } }, c: { kind: 'score', instructions: 'c', criteria: ['x'] } },
        model: 'modelo',
      },
    );
    assert.equal(decider.calls, 1);
    assert.deepEqual(Object.keys(decider.requests[0]?.questions ?? {}), ['a', 'b', 'c']);
    assert.equal(decider.requests[0]?.model, 'modelo');
    assert.deepEqual(fan.unavailable, []);
    assert.deepEqual(judgmentValues(fan.trace), [0.9, 0.6, 4]);
    assert.equal(fan.answers['a']?.status, 'answered');
    assert.equal(fan.answers['b']?.status, 'answered');
    assert.equal(fan.answers['c']?.status, 'answered');
  });

  it('un error de API convierte todas las preguntas en unknown, nunca en no ni en cero', async () => {
    const decider = scriptedDecider([new DecisionError('http', '502', { status: 502 })]);
    const fan = await fanOut(decider, { state: {}, questions: { a: noulQuestion, b: noulQuestion } });
    assert.equal(decider.calls, 1);
    assert.deepEqual(fan.unavailable, ['a', 'b']);
    for (const key of ['a', 'b'] as const) {
      const answer = fan.answers[key];
      assert.ok(answer);
      assert.equal(answer.status, 'unknown');
      assert.equal(answer.reason, '502');
    }
    assert.deepEqual(judgmentValues(fan.trace), []);
    assert.equal(fan.trace.entries.every((entry) => entry.kind === 'unavailable'), true);
    assert.equal(fan.trace.entries.length, 2);
  });

  it('los errores que no son DecisionError se propagan', async () => {
    const boom = new Error('boom');
    const decider = scriptedDecider([boom]);
    await assert.rejects(() => fanOut(decider, { state: {}, questions: { a: noulQuestion } }), (error: unknown) => error === boom);
  });

  it('NaN, infinito y tipos inesperados quedan unknown sin probabilidad', async () => {
    const malformed = {
      status: 'answered',
      question: 'c',
      answer: { kind: 'noul', probability: 'mucho' },
    } as unknown as JudgmentResult<NoulAnswer>;
    const decider = fakeDecider(() => answersFrom({
      a: noulResult('a', Number.NaN),
      b: noulResult('b', Number.POSITIVE_INFINITY),
      c: malformed,
    }));
    const fan = await fanOut(decider, { state: {}, questions: { a: noulQuestion, b: noulQuestion, c: noulQuestion } });
    assert.deepEqual(fan.unavailable, ['a', 'b', 'c']);
    assert.deepEqual(judgmentValues(fan.trace), []);
    for (const key of ['a', 'b', 'c'] as const) {
      assert.equal(fan.answers[key]?.status, 'unknown');
    }
  });

  it('conserva skipped/unknown del Decider y marca preguntas no devueltas', async () => {
    const decider = fakeDecider(() => answersFrom({
      a: skippedResult('a', 'fail-closed'),
      b: unknownResult('b', 'rechazado'),
    }));
    const fan = await fanOut(decider, { state: {}, questions: { a: noulQuestion, b: noulQuestion, c: noulQuestion } });
    assert.equal(fan.answers['a']?.status, 'skipped');
    assert.equal(fan.answers['b']?.status, 'unknown');
    assert.equal(fan.answers['c']?.status, 'unknown');
    assert.deepEqual(fan.unavailable, ['a', 'b', 'c']);
    assert.equal(
      fan.trace.entries.some((entry) => entry.kind === 'unavailable' && entry.status === 'skipped'),
      true,
    );
  });

  it('escribe en una traza inyectada', async () => {
    const builder = new TraceBuilder();
    builder.code('inicio');
    const decider = fakeDecider(() => answersFrom({ a: noulResult('a', 0.7) }));
    const fan = await fanOut(decider, { state: {}, questions: { a: noulQuestion } }, { trace: builder });
    assert.equal(fan.trace, builder.build());
    assert.deepEqual(codeLabels(fan.trace), ['inicio']);
    assert.deepEqual(judgmentValues(fan.trace), [0.7]);
  });
});

describe('traza y errores', () => {
  it('TraceBuilder registra las tres partes y congela el resultado al construir', () => {
    const builder = new TraceBuilder();
    builder.code('inicio', 'detalle').judgment('a', 0.8, 'noul').human('revisión', 'banda media').unavailable('b', 'unknown', 'sin juicio');
    assert.equal(builder.length, 4);
    const built = builder.build();
    assert.deepEqual(built.entries.map((entry) => entry.kind), ['code', 'judgment', 'human', 'unavailable']);
    builder.code('después');
    assert.equal(built.entries.length, 4);
  });

  it('TraceBuilder.merge incorpora las entradas de otra traza', () => {
    const source = new TraceBuilder();
    source.code('tabla', 'fila elegida');
    const target = new TraceBuilder();
    target.code('inicio').merge(source.build());
    assert.deepEqual(codeLabels(target.build()), ['inicio', 'tabla']);
    assert.deepEqual(emptyTrace(), { entries: [] });
  });

  it('renderTrace y formatDecision muestran código, juicio y humano', () => {
    const trace = new TraceBuilder()
      .code('fila', 'detalle')
      .judgment('a', 0.85, 'noul')
      .human('humano', 'razon')
      .unavailable('b', 'skipped', 'circuit-open')
      .build();
    assert.equal(renderTrace(trace), [
      'code     fila · detalle',
      'judgment a = 0.85 · noul',
      'human    humano · razon',
      'missing  b (skipped) · circuit-open',
    ].join('\n'));
    assert.equal(
      formatDecision({ outcome: { status: 'ok' }, source: 'code', trace }),
      `exit     {"status":"ok"} [code]\n${renderTrace(trace)}`,
    );
  });

  it('los helpers de tipos distinguen answered, unavailable y políticas', () => {
    assert.deepEqual(VERDICT_LABELS, ['supported', 'unsupported', 'declined']);
    assert.equal(isVerdictLabel('supported'), true);
    assert.equal(isVerdictLabel('unsupported'), true);
    assert.equal(isVerdictLabel('declined'), true);
    assert.equal(isVerdictLabel('maybe'), false);
    const answered: JudgmentResult<Answer> = noulResult('a', 0.9);
    const missing: JudgmentResult<Answer> = unknownResult('a', 'sin juicio');
    assert.equal(isAnswered(answered), true);
    assert.equal(isUnavailable(answered), false);
    assert.equal(isUnavailable(missing), true);
    assert.equal(effectivePolicy(missing, 'fail-open'), 'fail-open');
    assert.equal(effectivePolicy(skippedResult('a', 'fail-closed'), 'fail-open'), 'fail-closed');
    assert.equal(effectivePolicy(skippedResult('a', 'fail-open'), 'fail-closed'), 'fail-open');
  });

  it('DecisionError conserva código, causa, estado y pregunta', () => {
    const cause = new Error('origen');
    const error = new DecisionError('http', 'fallo', { cause, status: 503, question: 'q' });
    assert.equal(error.name, 'DecisionError');
    assert.equal(error.code, 'http');
    assert.equal(error.status, 503);
    assert.equal(error.question, 'q');
    assert.equal(error.cause, cause);
    assert.equal(isDecisionError(error), true);
    assert.equal(isDecisionError(error, 'http'), true);
    assert.equal(isDecisionError(error, 'transport'), false);
    assert.equal(isDecisionError(new Error('otro')), false);
  });
});
