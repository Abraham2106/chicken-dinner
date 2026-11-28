// Fase determinista y precedencia explícita. El código manda: un fallo de un
// check anula cualquier dictamen del juez, incluso un "pass" del juez. El juez
// solo decide cuando el código no ha fallado.

import { EvalsError, isEvalsError } from './errors.ts';
import { assertCheckResult } from './checks.ts';
import type {
  CheckInput,
  CheckResult,
  DeterministicCheck,
  DeterministicVerdict,
  FailedCheck,
  JudgeVerdict,
  PrecedenceVerdict,
} from './types.ts';
import { requireNonEmpty } from './util.ts';

export async function evaluateDeterministic(
  checks: readonly DeterministicCheck[],
  input: CheckInput,
): Promise<DeterministicVerdict> {
  requireNonEmpty(input.caseId, 'caseId');
  requireNonEmpty(input.prompt, 'prompt');
  if (typeof input.output !== 'string') {
    throw new EvalsError('invalid_option', 'output debe ser una cadena');
  }
  const failed: FailedCheck[] = [];
  const passed: string[] = [];
  for (const check of checks) {
    requireNonEmpty(check.id, 'check.id');
    let raw: CheckResult;
    try {
      raw = await check.evaluate(input);
    } catch (cause) {
      // Un error del check NO es un fallo ni un "no": se propaga como error.
      if (isEvalsError(cause)) throw cause;
      throw new EvalsError('invalid_check_result', `el check ${check.id} falló al ejecutarse`, { cause });
    }
    const result = assertCheckResult(raw);
    if (result.status === 'fail') {
      failed.push({ checkId: check.id, reason: result.reason, label: check.label ?? 'deterministic_failure' });
    } else if (result.status === 'pass') {
      passed.push(check.id);
    }
  }
  return {
    outcome: failed.length > 0 ? 'fail' : passed.length > 0 ? 'pass' : 'not_applicable',
    failed,
    passed,
  };
}

/** Aplica la regla de oro: código > juez. Se exporta para probarla aislada. */
export function applyPrecedence(
  deterministic: DeterministicVerdict,
  judge: JudgeVerdict | null,
): PrecedenceVerdict {
  if (deterministic.outcome === 'fail') {
    return {
      outcome: 'fail',
      source: 'code',
      labels: ['deterministic_failure', ...deterministic.failed.map((item) => item.label)],
      score: null,
      detail: deterministic.failed.map((item) => `${item.checkId}: ${item.reason}`).join('; '),
    };
  }
  if (judge === null) {
    if (deterministic.outcome === 'pass') {
      return {
        outcome: 'pass',
        source: 'code',
        labels: [],
        score: null,
        detail: `checks deterministas superados: ${deterministic.passed.join(', ')}`,
      };
    }
    return {
      outcome: 'fail',
      source: 'none',
      labels: ['no_verdicts'],
      score: null,
      detail: 'no hay checks aplicables ni dictamen del juez',
    };
  }
  if (judge.outcome === 'fail') {
    return {
      outcome: 'fail',
      source: 'judge',
      labels: judge.labels,
      score: judge.score,
      detail: judge.detail,
    };
  }
  return { outcome: 'pass', source: 'judge', labels: [], score: judge.score, detail: judge.detail };
}
