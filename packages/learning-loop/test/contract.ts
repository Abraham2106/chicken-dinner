// Suite de contrato del puerto LearningSession. Todo adapter (en memoria,
// durable o falso) debe pasarla tal cual. La tarjeta con id `boom` debe estar
// configurada en el harness para fallar en el evaluador; las demás usan el
// evaluador exacto del paquete. Se presupone criticidad `low`.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LearningLoopError } from '../src/index.ts';
import type { CardInput, LearningSession } from '../src/index.ts';
import type { ManualClock } from '../src/testing.ts';

export interface SessionContractHarness {
  readonly session: LearningSession;
  readonly clock: ManualClock;
  cleanup(): void | Promise<void>;
}

export type SessionContractFactory = () => SessionContractHarness | Promise<SessionContractHarness>;

export function contractCard(id: string): CardInput {
  return {
    id,
    prompt: `¿Cuál es el valor de ${id}?`,
    answer: 'respuesta-correcta',
    accepted: ['respuesta correcta'],
    hints: ['pista-general', 'pista-especifica'],
  };
}

async function expectCode(body: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await body();
  } catch (error) {
    assert.ok(error instanceof LearningLoopError, `se esperaba LearningLoopError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

async function untilRevealable(session: LearningSession, cardId: string): Promise<void> {
  const needed = session.policy.minRetrievalsBeforeReveal;
  for (let index = 0; index < needed; index += 1) {
    await session.submit({ cardId, recalled: 'respuesta correcta', confidence: 0.8, usedHint: false });
  }
  const prompt = await session.ask(cardId);
  assert.equal(prompt.canReveal, true);
}

export function runSessionContract(adapter: string, factory: SessionContractFactory): void {
  describe(`contrato LearningSession (${adapter})`, () => {
    const scenario = (name: string, body: (harness: SessionContractHarness) => Promise<void>): void => {
      it(name, async () => {
        const harness = await factory();
        try {
          await body(harness);
        } finally {
          await harness.cleanup();
        }
      });
    };

    scenario('addCard y ask no filtran la respuesta ni las alternativas', async ({ session }) => {
      const view = await session.addCard(contractCard('oculto'));
      assert.equal(view.hintCount, 2);
      const prompt = await session.ask('oculto');
      assert.equal(prompt.hints.length, 2);
      assert.equal(prompt.hintLevel, 2);
      for (const hidden of ['respuesta-correcta', 'respuesta correcta']) {
        assert.ok(!JSON.stringify(prompt).includes(hidden));
        assert.ok(!JSON.stringify(await session.snapshot()).includes(hidden));
        assert.ok(!JSON.stringify(await session.list()).includes(hidden));
      }
    });

    scenario('revelar antes de evocar falla con recall_required', async ({ session }) => {
      await session.addCard(contractCard('sin-intento'));
      await expectCode(() => session.reveal('sin-intento'), 'recall_required');
      assert.equal((await session.ask('sin-intento')).canReveal, false);
    });

    scenario('un intento vacío o una confianza fuera de rango se rechazan', async ({ session }) => {
      await session.addCard(contractCard('validacion'));
      await expectCode(
        () => session.submit({ cardId: 'validacion', recalled: '   ', confidence: 0.5, usedHint: false }),
        'invalid_attempt',
      );
      await expectCode(
        () => session.submit({ cardId: 'validacion', recalled: 'algo', confidence: 1.1, usedHint: false }),
        'invalid_attempt',
      );
      assert.equal((await session.ask('validacion')).attempts, 0);
    });

    scenario('tras la evocación exigida se puede revelar, pero no dos veces seguidas', async ({ session }) => {
      await session.addCard(contractCard('revelar'));
      await untilRevealable(session, 'revelar');
      const reveal = await session.reveal('revelar');
      assert.equal(reveal.answer, 'respuesta-correcta');
      assert.equal(reveal.accepted.length, 1);
      assert.equal(reveal.attemptsUsed, session.policy.minRetrievalsBeforeReveal);
      await expectCode(() => session.reveal('revelar'), 'recall_required');
    });

    scenario('un fallo del evaluador se tipa y no cuenta como evocación', async ({ session }) => {
      await session.addCard(contractCard('boom'));
      await expectCode(
        () => session.submit({ cardId: 'boom', recalled: 'respuesta-correcta', confidence: 0.9, usedHint: false }),
        'evaluation_failed',
      );
      assert.equal((await session.ask('boom')).attempts, 0);
      await expectCode(() => session.reveal('boom'), 'recall_required');
    });

    scenario('la brecha creer/recordar se mide aunque el recuerdo falle', async ({ session }) => {
      await session.addCard(contractCard('brecha'));
      await session.submit({ cardId: 'brecha', recalled: 'no lo recuerdo', confidence: 1, usedHint: false });
      const gap = await session.report('brecha');
      assert.equal(gap.attempts, 1);
      assert.equal(gap.recallRate, 0);
      assert.equal(gap.beliefMean, 1);
      assert.equal(gap.signedGap, 1);
      assert.equal(gap.absoluteGap, 1);
      assert.equal(gap.calibration, 'overconfident');
      assert.equal(gap.withinTolerance, false);
      assert.equal(gap.believedKnown, 1);
      assert.equal(gap.believedKnownButFailed, 1);
      assert.equal(gap.samples.length, 1);
      assert.equal(gap.samples[0]?.signedGap, 1);
    });

    scenario('el andamiaje se retira con aciertos sin pista y se restaura con fallos', async ({ session }) => {
      await session.addCard(contractCard('pistas'));
      assert.equal((await session.ask('pistas')).hints.length, 2);
      await session.submit({ cardId: 'pistas', recalled: 'respuesta-correcta', confidence: 0.8, usedHint: false });
      assert.equal((await session.ask('pistas')).hintLevel, 1);
      await session.submit({ cardId: 'pistas', recalled: 'respuesta-correcta', confidence: 0.8, usedHint: false });
      assert.equal((await session.ask('pistas')).hintLevel, 0);
      const failed = await session.submit({ cardId: 'pistas', recalled: 'otra cosa', confidence: 0.2, usedHint: false });
      assert.equal(failed.hintLevel, 1);
      assert.equal(failed.restores, 1);
      assert.equal((await session.ask('pistas')).hints.length, 1);
    });

    scenario('el reloj inyectable rige la fecha del siguiente repaso', async ({ session, clock }) => {
      await session.addCard(contractCard('tiempo'));
      const before = await session.ask('tiempo');
      clock.advance(60_000);
      const expectedNow = clock.now();
      const attempt = await session.submit({
        cardId: 'tiempo',
        recalled: 'respuesta-correcta',
        confidence: 0.8,
        usedHint: false,
      });
      assert.equal(attempt.at, expectedNow);
      assert.ok(Date.parse((await session.ask('tiempo')).dueAt) > Date.parse(before.dueAt));
    });

    scenario('tarjetas duplicadas y desconocidas son errores tipados', async ({ session }) => {
      await session.addCard(contractCard('unica'));
      await expectCode(() => session.addCard(contractCard('unica')), 'duplicate_card');
      await expectCode(() => session.ask('inexistente'), 'card_not_found');
      await expectCode(() => session.report('inexistente'), 'card_not_found');
    });

    scenario('list y snapshot reflejan el estado sin exponer la respuesta', async ({ session }) => {
      await session.addCard(contractCard('estado'));
      await session.submit({ cardId: 'estado', recalled: 'respuesta-correcta', confidence: 0.7, usedHint: false });
      const snapshot = await session.snapshot();
      const cards = await session.list();
      assert.equal(snapshot.cards.length, 1);
      assert.equal(cards.length, 1);
      assert.equal(cards[0]?.attempts, 1);
      assert.equal(snapshot.cards[0]?.gap.attempts, 1);
      assert.equal(snapshot.criticality, 'low');
      assert.ok(!JSON.stringify(snapshot).includes('respuesta-correcta'));
    });
  });
}
