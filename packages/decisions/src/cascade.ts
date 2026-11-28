// Cascada verificada: proponer barato, verificar con Jev, escalar sólo cuando
// la respuesta no está soportada, y preguntar a una persona si nada sirve.
// https://openrouter.ai/docs/cookbook/evaluate-and-optimize/jev-verified-cascade.md

import { DecisionError, isDecisionError } from './errors.ts';
import { fanOut } from './fanout.ts';
import { verdictFromAnswer } from './judgments.ts';
import { TraceBuilder } from './trace.ts';
import type { Decision } from './trace.ts';
import { isAnswered } from './types.ts';
import type { ChoiceAnswer, ChoiceQuestion, Decider, FailPolicy, Verdict, VerdictLabel } from './types.ts';

export interface CascadeTier {
  readonly id: string;
  readonly propose: (tier: string, trace: TraceBuilder) => Promise<string>;
}

export interface CascadeOptions {
  readonly decider: Decider;
  readonly state: Readonly<Record<string, unknown>>;
  readonly tiers: readonly CascadeTier[];
  readonly accept?: number;
  readonly onUnavailable?: FailPolicy;
  readonly question?: ChoiceQuestion<VerdictLabel>;
  readonly questionKey?: string;
  readonly model?: string;
}

export interface VerdictRecord {
  readonly tier: string;
  readonly verdict: Verdict;
}

export interface CascadeSend {
  readonly route: 'send';
  readonly model: string;
  readonly answer: string;
  readonly verdicts: readonly VerdictRecord[];
}

export interface CascadeHandoff {
  readonly route: 'handoff';
  readonly model: string;
  readonly answer: string;
  readonly reason: string;
  readonly verdicts: readonly VerdictRecord[];
}

export type CascadeOutcome = CascadeSend | CascadeHandoff;

export const DEFAULT_VERIFY_QUESTION: ChoiceQuestion<VerdictLabel> = {
  kind: 'choice',
  instructions: 'Compare draft_answer with the context in state. Which label describes it?',
  criteria: {
    supported: 'The answer addresses the question and every fact, number and policy in it appears in the context.',
    unsupported: 'The answer states a fact, number or policy absent from the context, contradicts it, or answers a different question.',
    declined: 'The answer says the context does not cover the question and adds no facts of its own.',
  },
};

export async function verifiedCascade(options: CascadeOptions): Promise<Decision<CascadeOutcome>> {
  const accept = options.accept ?? 0.8;
  if (!Number.isFinite(accept) || accept < 0 || accept > 1) {
    throw new DecisionError('invalid_option', 'accept debe ser un número finito en [0, 1]');
  }
  if (options.tiers.length === 0) throw new DecisionError('invalid_option', 'la cascada necesita al menos un nivel');
  const key = options.questionKey ?? 'support';
  const fallback = options.onUnavailable ?? 'fail-closed';
  const question = options.question ?? DEFAULT_VERIFY_QUESTION;
  const builder = new TraceBuilder();
  builder.code('cascada verificada', `${options.tiers.length} niveles · aceptar ≥ ${accept}`);
  const verdicts: VerdictRecord[] = [];
  let answer = '';
  let model = options.tiers[0]?.id ?? '';

  for (const tier of options.tiers) {
    model = tier.id;
    try {
      answer = await tier.propose(tier.id, builder);
    } catch (error) {
      if (!isDecisionError(error)) throw error;
      builder.unavailable(`propose:${tier.id}`, 'unknown', error.message);
      continue;
    }
    builder.code(`propuesta ${tier.id}`, answer);

    const fan = await fanOut(
      options.decider,
      {
        state: { ...options.state, draft_answer: answer },
        questions: { [key]: question },
        model: options.model,
      },
      { trace: builder },
    );
    const result = fan.answers[key];
    if (result === undefined || !isAnswered(result) || result.answer.kind !== 'choice') {
      const reason = result === undefined
        ? 'sin veredicto'
        : result.status === 'answered'
          ? 'el veredicto no es un choice'
          : result.reason;
      if (fallback === 'fail-open') {
        builder.human('verificación no disponible', `${reason}; se envía sin verificar`);
        return {
          outcome: { route: 'send', model, answer, verdicts },
          source: 'fallback',
          trace: builder.build(),
        };
      }
      builder.human('verificación no disponible', reason);
      return {
        outcome: { route: 'handoff', model, answer, reason, verdicts },
        source: 'human',
        trace: builder.build(),
      };
    }

    let verdict: Verdict;
    try {
      verdict = verdictFromAnswer(result.answer as ChoiceAnswer<string>);
    } catch (error) {
      const reason = isDecisionError(error) ? error.message : 'veredicto inválido';
      builder.unavailable(`verify:${tier.id}`, 'unknown', reason);
      if (fallback === 'fail-open') {
        builder.human('veredicto inválido', reason);
        return {
          outcome: { route: 'send', model, answer, verdicts },
          source: 'fallback',
          trace: builder.build(),
        };
      }
      return {
        outcome: { route: 'handoff', model, answer, reason, verdicts },
        source: 'human',
        trace: builder.build(),
      };
    }
    verdicts.push({ tier: tier.id, verdict });
    builder.code(`veredicto ${tier.id}`, `${verdict.choice} = ${verdict.confidence}`);

    if (verdict.choice === 'supported' && verdict.confidence >= accept) {
      return { outcome: { route: 'send', model, answer, verdicts }, source: 'model', trace: builder.build() };
    }
    if (verdict.choice === 'declined') {
      const reason = 'el contexto no cubre la pregunta';
      builder.human('entrega a persona', reason);
      return { outcome: { route: 'handoff', model, answer, reason, verdicts }, source: 'human', trace: builder.build() };
    }
    builder.code('escalar', `${tier.id} no aceptado`);
  }

  const reason = 'ningún nivel produjo una respuesta aceptada';
  builder.human('entrega a persona', reason);
  return { outcome: { route: 'handoff', model, answer, reason, verdicts }, source: 'human', trace: builder.build() };
}
