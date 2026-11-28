import type { BondEvent, RuleParams } from './types.ts';
export class StandingError extends Error {
  readonly code: 'standing.invalid_argument' | 'standing.owner_required';
  constructor(code: 'standing.invalid_argument' | 'standing.owner_required', message: string) { super(message); this.name = 'StandingError'; this.code = code; }
}
export interface RuleTerms { reinforce: number; punish: number; forget: number }
export interface RuleResult { next: number; delta: number; terms: RuleTerms }
function finite(value: number, label: string): void { if (!Number.isFinite(value)) throw new StandingError('standing.invalid_argument', `${label} debe ser finito`); }
function clip(value: number): number { return Math.min(1, Math.max(0, value)); }
export function applyRule(W: number, event: BondEvent, params: RuleParams): RuleResult {
  finite(W, 'W');
  if (W < 0 || W > 1) throw new StandingError('standing.invalid_argument', 'W debe estar en [0, 1]');
  finite(params.eta0, 'eta0'); finite(params.etaPlus, 'etaPlus'); finite(params.etaMinus, 'etaMinus'); finite(params.lambda, 'lambda');
  if (params.eta0 < 0 || params.etaPlus < 0 || params.etaMinus < 0 || params.lambda < 0 || params.lambda > 1) throw new StandingError('standing.invalid_argument', 'Parámetros fuera de rango');
  if (event.kind === 'human-correction') {
    finite(event.value, 'value');
    if (event.value < 0 || event.value > 1) throw new StandingError('standing.invalid_argument', 'value debe estar en [0, 1]');
    const next = clip(event.value);
    return { next, delta: next - W, terms: { reinforce: 0, punish: 0, forget: 0 } };
  }
  if (event.kind === 'decay') {
    finite(event.elapsedDays, 'elapsedDays');
    if (event.elapsedDays < 0) throw new StandingError('standing.invalid_argument', 'elapsedDays no puede ser negativo');
    const next = W * (1 - params.lambda) ** event.elapsedDays;
    return { next: clip(next), delta: next - W, terms: { reinforce: 0, punish: 0, forget: next - W } };
  }
  const adopted = event.kind === 'continuity-flag' ? 0 : event.adopted;
  const outcome = event.kind === 'continuity-flag' ? 0 : event.outcome;
  const failed = event.kind === 'continuity-flag' ? 1 : event.failed;
  finite(outcome, 'outcome');
  if (outcome < 0 || outcome > 1) throw new StandingError('standing.invalid_argument', 'outcome debe estar en [0, 1]');
  if ((adopted !== 0 && adopted !== 1) || (failed !== 0 && failed !== 1)) throw new StandingError('standing.invalid_argument', 'adopted y failed deben ser 0 o 1');
  const reinforce = (params.eta0 + params.etaPlus * outcome) * adopted * (1 - W) * (failed === 1 ? 0 : 1);
  const punish = -params.etaMinus * failed * W;
  const forget = -params.lambda * W;
  const delta = reinforce + punish + forget;
  return { next: clip(W + delta), delta, terms: { reinforce, punish, forget } };
}



