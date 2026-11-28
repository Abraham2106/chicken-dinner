// Integración del adapter en memoria con el motor, los puertos y los fakes.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LearningLoopError,
  asLearningLoopError,
  createMemoryLearningSession,
  createMemoryStateStore,
  resolvePolicy,
} from '../src/index.ts';
import type { CardInput, LearningSession, RecallEvaluatorResult, SessionStateStore } from '../src/index.ts';
import { createFakeEvaluator, createFakeLearningSession, createManualClock } from '../src/testing.ts';

const card: CardInput = {
  id: 'sesion',
  prompt: '¿Cuál es la capital de Francia?',
  answer: 'París',
  accepted: ['Paris'],
  hints: ['pista-general', 'pista-especifica'],
};

async function expectCode(body: () => Promise<unknown>, code: string): Promise<LearningLoopError> {
  try {
    await body();
  } catch (error) {
    assert.ok(error instanceof LearningLoopError, `se esperaba LearningLoopError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`se esperaba el error ${code}`);
}

async function submitTimes(session: LearningSession, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false });
  }
}

describe('sesión en memoria', () => {
  it('la criticidad decide cuántas evocaciones se exigen antes de revelar', async () => {
    for (const [criticality, needed] of [['low', 1], ['high', 2], ['critical', 3]] as const) {
      const session = createMemoryLearningSession({ criticality, clock: createManualClock() });
      await session.addCard({ ...card, id: `crit-${criticality}` });
      for (let index = 0; index < needed - 1; index += 1) {
        await session.submit({ cardId: `crit-${criticality}`, recalled: 'Paris', confidence: 1, usedHint: false });
      }
      assert.equal((await session.ask(`crit-${criticality}`)).canReveal, false);
      await expectCode(() => session.reveal(`crit-${criticality}`), 'recall_required');
      await session.submit({ cardId: `crit-${criticality}`, recalled: 'Paris', confidence: 1, usedHint: false });
      const reveal = await session.reveal(`crit-${criticality}`);
      assert.equal(reveal.attemptsUsed, needed);
    }
  });

  it('acepta una política override sin mutar el preset compartido', async () => {
    const custom = resolvePolicy('low', { minRetrievalsBeforeReveal: 2 });
    const session = createMemoryLearningSession({
      criticality: 'low',
      policy: { minRetrievalsBeforeReveal: 2 },
      clock: createManualClock(),
    });
    await session.addCard(card);
    assert.equal(session.policy.minRetrievalsBeforeReveal, 2);
    assert.equal(custom.minRetrievalsBeforeReveal, 2);
    assert.equal(resolvePolicy('low').minRetrievalsBeforeReveal, 1);
    await session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false });
    assert.equal((await session.ask('sesion')).canReveal, false);
    await submitTimes(session, 1);
    assert.equal((await session.ask('sesion')).canReveal, true);
  });

  it('un resultado malformado del evaluador se tipa y no registra intento', async () => {
    const evaluator = {
      evaluate: (): RecallEvaluatorResult => ({ correct: 'si' } as unknown as RecallEvaluatorResult),
    };
    const session = createMemoryLearningSession({ clock: createManualClock(), evaluator });
    await session.addCard(card);
    await expectCode(
      () => session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false }),
      'invalid_evaluator_result',
    );
    assert.equal((await session.ask('sesion')).attempts, 0);
  });

  it('un error ajeno del evaluador conserva su causa y no se vuelve "incorrecto"', async () => {
    const cause = new Error('caída del puerto');
    const evaluator = {
      evaluate: (): RecallEvaluatorResult => {
        throw cause;
      },
    };
    const session = createMemoryLearningSession({ clock: createManualClock(), evaluator });
    await session.addCard(card);
    const error = await expectCode(
      () => session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false }),
      'evaluation_failed',
    );
    assert.equal(error.cause, cause);
    assert.equal((await session.ask('sesion')).attempts, 0);
  });

  it('un reloj-function se usa tal cual y sella la fecha del intento', async () => {
    const iso = '2030-05-06T07:08:09.000Z';
    const session = createMemoryLearningSession({ clock: () => iso });
    await session.addCard(card);
    const result = await session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false });
    assert.equal(result.at, iso);
    assert.equal((await session.snapshot()).cards[0]?.dueAt, '2030-05-10T07:08:09.000Z');
  });

  it('los fallos del store se tipan storage_failed sin devolver listas vacías', async () => {
    const broken: SessionStateStore = {
      get: () => {
        throw new Error('caída del store');
      },
      put: () => undefined,
      list: () => {
        throw new Error('caída del listado');
      },
    };
    const session = createMemoryLearningSession({ clock: createManualClock(), store: broken });
    await expectCode(() => session.addCard(card), 'storage_failed');
    await expectCode(() => session.list(), 'storage_failed');
    await expectCode(() => session.snapshot(), 'storage_failed');
  });

  it('revelar reinicia la compuerta pero conserva la brecha acumulada', async () => {
    const session = createMemoryLearningSession({ clock: createManualClock() });
    await session.addCard(card);
    await session.submit({ cardId: 'sesion', recalled: 'Paris', confidence: 1, usedHint: false });
    await session.reveal('sesion');
    assert.equal((await session.ask('sesion')).canReveal, false);
    await expectCode(() => session.reveal('sesion'), 'recall_required');
    const gap = await session.report('sesion');
    assert.equal(gap.attempts, 1);
    assert.equal(gap.signedGap, 0);
    assert.equal(gap.calibration, 'calibrated');
  });

  it('sin intentos la brecha queda unmeasured, nunca calibrada por defecto', async () => {
    const session = createMemoryLearningSession({ clock: createManualClock() });
    await session.addCard(card);
    const gap = await session.report('sesion');
    assert.equal(gap.calibration, 'unmeasured');
    assert.equal(gap.withinTolerance, false);
    assert.equal((await session.snapshot()).cards[0]?.mastered, false);
  });

  it('el store en memoria conserva estados y rechaza claves incoherentes', async () => {
    const store = createMemoryStateStore();
    assert.deepEqual(store.list(), []);
    const session = createMemoryLearningSession({ store, clock: createManualClock() });
    await session.addCard(card);
    const state = store.get('sesion');
    assert.equal(state?.card.id, 'sesion');
    assert.ok(state !== undefined);
    expectCodeSync(() => store.put('otra', state), 'invalid_option');
  });

  it('los fakes de testing usan el mismo motor y registran las llamadas del evaluador', async () => {
    const fake = createFakeLearningSession({ evaluatorOptions: { failFor: ['boom'] } });
    await fake.session.addCard({ ...card, id: 'ok' });
    await fake.session.addCard({ ...card, id: 'boom' });
    await fake.session.submit({ cardId: 'ok', recalled: 'Paris', confidence: 1, usedHint: false });
    assert.equal(fake.evaluator.calls.length, 1);
    assert.equal(fake.evaluator.calls[0]?.expected, 'París');
    assert.equal((await fake.session.report('ok')).recallRate, 1);
    await expectCode(
      () => fake.session.submit({ cardId: 'boom', recalled: 'Paris', confidence: 1, usedHint: false }),
      'evaluation_failed',
    );
    assert.equal(fake.evaluator.calls.length, 2);
  });
});

function expectCodeSync(body: () => unknown, code: string): void {
  try {
    body();
  } catch (error) {
    assert.ok(error instanceof LearningLoopError);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}
