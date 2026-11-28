// Almacenes de referencia y regla de escalado: tres fallos de un mismo criterio en
// corridas distintas dentro de 14 días generan una propuesta `pending`. El módulo
// nunca aplica el cambio: solo un humano puede decidirlo.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScorerError } from '../src/errors.ts';
import { parseCriteria } from '../src/criteria.ts';
import { distinctRuns, failuresInWindow, recordGrade } from '../src/ledger.ts';
import { decideProposal, findEscalations, generateProposals } from '../src/proposals.ts';
import { createManualClock, MemoryFailureLedger, MemoryProposalStore } from '../src/testing.ts';
import { runContract } from './contract.ts';
import type { RunGrade, Verdict } from '../src/types.ts';

const NOW = Date.parse('2026-11-28T00:00:00.000Z');
const DAY = 86_400_000;
const CRITERIA = parseCriteria('- `C1` (claim-evidence) Toda afirmación tiene evidencia.');

runContract('memoria', () => ({
  ledger: new MemoryFailureLedger(),
  proposals: new MemoryProposalStore(),
}));

function grade(runId: string, daysAgo: number, pass: boolean): RunGrade {
  const verdict: Verdict = { pass, reason: pass ? 'verde' : 'afirmación sin evidencia', evidence: ['c1'] };
  return {
    runId,
    runAt: new Date(NOW - daysAgo * DAY).toISOString(),
    gradedAt: new Date(NOW).toISOString(),
    verdicts: { C1: verdict },
  };
}

function clock() {
  return createManualClock(NOW);
}

describe('historial de fallos', () => {
  it('recordGrade guarda solo los veredictos que fallan, sin duplicar una recalificación', async () => {
    const ledger = new MemoryFailureLedger();
    const failed = await recordGrade(ledger, grade('run-1', 1, false));
    await recordGrade(ledger, grade('run-2', 1, true));
    await recordGrade(ledger, grade('run-1', 1, false));
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.id, 'run-1::C1');
    assert.equal(await ledger.size, 1);
    assert.equal((await ledger.list('C1')).length, 1);
  });

  it('la ventana respeta el reloj y cuenta corridas distintas', async () => {
    const ledger = new MemoryFailureLedger();
    await recordGrade(ledger, grade('run-1', 13, false));
    await recordGrade(ledger, grade('run-2', 15, false));
    const inside = failuresInWindow(await ledger.list('C1'), NOW, 14);
    assert.deepEqual(distinctRuns(inside), ['run-1']);
    assert.throws(() => failuresInWindow([], NOW, 0), (error: unknown) =>
      error instanceof ScorerError && error.code === 'invalid_option');
  });
});

describe('escalado a propuesta', () => {
  it('no propone nada con menos de tres corridas fallidas', async () => {
    const ledger = new MemoryFailureLedger();
    await recordGrade(ledger, grade('run-1', 2, false));
    await recordGrade(ledger, grade('run-2', 1, false));
    assert.deepEqual(await findEscalations(CRITERIA, ledger, { clock: clock() }), []);
  });

  it('tres fallos en 14 días proponen un diff pendiente, sin aplicarlo', async () => {
    const ledger = new MemoryFailureLedger();
    const proposals = new MemoryProposalStore();
    for (const [index, daysAgo] of [12, 4, 1].entries()) {
      await recordGrade(ledger, grade(`run-${index + 1}`, daysAgo ?? 1, false));
    }
    const created = await generateProposals(CRITERIA, ledger, proposals, { clock: clock() });
    assert.equal(created.length, 1);
    assert.deepEqual(created[0]?.runIds, ['run-1', 'run-2', 'run-3']);
    assert.equal(created[0]?.status, 'pending');
    assert.match(created[0]?.diff ?? '', /^\+\+\+ .*\(propuesta .*sin aplicar\)/m);
    assert.deepEqual(await generateProposals(CRITERIA, ledger, proposals, { clock: clock() }), []);
  });

  it('solo un humano explícito puede aprobar o rechazar la propuesta', async () => {
    const ledger = new MemoryFailureLedger();
    const proposals = new MemoryProposalStore();
    for (const [index, daysAgo] of [3, 2, 1].entries()) {
      await recordGrade(ledger, grade(`run-${index + 1}`, daysAgo ?? 1, false));
    }
    const [created] = await generateProposals(CRITERIA, ledger, proposals, { clock: clock() });
    assert.ok(created !== undefined);
    await assert.rejects(
      decideProposal(proposals, created.id, { decision: 'approved', actor: '   ' }, clock()),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_decision',
    );
    const decided = await decideProposal(
      proposals, created.id, { decision: 'approved', actor: 'ana', note: 'revisado' }, clock(),
    );
    assert.equal(decided.status, 'approved');
    assert.equal(decided.decidedBy, 'ana');
    assert.equal(decided.decidedAt, new Date(NOW).toISOString());
    assert.equal(decided.decisionNote, 'revisado');
    await assert.rejects(
      decideProposal(proposals, created.id, { decision: 'rejected', actor: 'ana' }, clock()),
      (error: unknown) => error instanceof ScorerError && error.code === 'invalid_decision',
    );
  });
});
