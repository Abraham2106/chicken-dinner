// Historial de fallos por criterio. Los fallos se identifican por corrida+criterio
// para que recalificar una corrida no cuente dos veces el mismo fallo.
// Regla de escalado: https://fly.io/blog/holding-the-door-for-agents/

import { ScorerError } from './errors.ts';
import type { FailureLedger, FailureRecord, RunGrade } from './types.ts';

const DAY_MS = 86_400_000;

export function failureId(runId: string, criterionId: string): string {
  return `${runId}::${criterionId}`;
}

export async function recordGrade(ledger: FailureLedger, grade: RunGrade): Promise<readonly FailureRecord[]> {
  const timestamp = Date.parse(grade.runAt);
  if (Number.isNaN(timestamp)) throw new ScorerError('invalid_run', `corrida ${grade.runId}: runAt no es una fecha ISO`);
  const recorded: FailureRecord[] = [];
  for (const [criterionId, verdict] of Object.entries(grade.verdicts)) {
    if (verdict.pass) continue;
    const failure: FailureRecord = {
      id: failureId(grade.runId, criterionId),
      criterionId,
      runId: grade.runId,
      at: grade.runAt,
      reason: verdict.reason,
      evidence: [...verdict.evidence],
    };
    await ledger.record(failure);
    recorded.push(failure);
  }
  return recorded;
}

export function failuresInWindow(
  failures: readonly FailureRecord[],
  now: number,
  windowDays: number,
): readonly FailureRecord[] {
  if (!Number.isFinite(now) || !Number.isFinite(windowDays) || windowDays <= 0) {
    throw new ScorerError('invalid_option', 'now y windowDays deben ser finitos; windowDays > 0');
  }
  const start = now - windowDays * DAY_MS;
  return failures.filter((failure) => {
    const at = Date.parse(failure.at);
    if (Number.isNaN(at)) throw new ScorerError('invalid_run', `fallo ${failure.id}: at no es una fecha ISO`);
    return at >= start && at <= now;
  });
}

// La regla habla de "tres veces": tres corridas distintas, no tres reintentos
// sobre la misma corrida. El historial ya deduplica por id, pero se refuerza aquí.
export function distinctRuns(failures: readonly FailureRecord[]): readonly string[] {
  return [...new Set(failures.map((failure) => failure.runId))].sort();
}
