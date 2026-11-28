// Suite de contrato de los almacenes del calificador. Todo adapter de FailureLedger
// y ProposalStore debe pasarla tal cual. Cada escenario recibe almacenes nuevos.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScorerError } from '../src/errors.ts';
import type { FailureLedger, FailureRecord, Proposal, ProposalStore } from '../src/types.ts';

export interface StoreHarness {
  readonly ledger: FailureLedger;
  readonly proposals: ProposalStore;
}

export type StoreFactory = () => StoreHarness | Promise<StoreHarness>;

function failure(runId: string, criterionId: string, at: string): FailureRecord {
  return {
    id: `${runId}::${criterionId}`,
    criterionId,
    runId,
    at,
    reason: 'afirmación sin evidencia',
    evidence: ['c1'],
  };
}

function proposal(id: string, criterionId: string): Proposal {
  return {
    id,
    criterionId,
    criterionText: 'criterio de prueba',
    runIds: ['run-1', 'run-2', 'run-3'],
    at: '2026-11-27T12:00:00.000Z',
    status: 'pending',
    file: 'criteria.md',
    diff: '--- criteria.md\n+++ criteria.md (propuesta)\n@@ -1,0 +2,1 @@\n+- refuerzo\n',
    rationale: 'tres fallos',
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
  };
}

async function expectCode(code: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    assert.ok(error instanceof ScorerError, `se esperaba ScorerError, llegó ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`se esperaba el error ${code}`);
}

export function runContract(adapter: string, factory: StoreFactory): void {
  describe(`contrato de almacenes (${adapter})`, () => {
    it('registra fallos de forma idempotente y filtra por criterio', async () => {
      const { ledger } = await factory();
      await ledger.record(failure('run-1', 'C1', '2026-11-27T10:00:00.000Z'));
      await ledger.record(failure('run-1', 'C1', '2026-11-27T10:00:00.000Z'));
      await ledger.record(failure('run-2', 'C1', '2026-11-27T11:00:00.000Z'));
      await ledger.record(failure('run-3', 'C2', '2026-11-27T11:30:00.000Z'));

      const all = await ledger.list();
      assert.equal(all.length, 3);
      const c1 = await ledger.list('C1');
      assert.equal(c1.length, 2);
      assert.deepEqual(c1.map((item) => item.runId).sort(), ['run-1', 'run-2']);
      assert.deepEqual(c1[0]?.evidence, ['c1']);
    });

    it('devuelve copias: mutar lo leído no altera el almacén', async () => {
      const { ledger } = await factory();
      await ledger.record(failure('run-1', 'C1', '2026-11-27T10:00:00.000Z'));
      const first = (await ledger.list('C1'))[0];
      assert.ok(first !== undefined);
      first.evidence.push('falso');
      const again = (await ledger.list('C1'))[0];
      assert.deepEqual(again?.evidence, ['c1']);
    });

    it('guarda propuestas pendientes, las lista por estado y detecta el criterio', async () => {
      const { proposals } = await factory();
      await proposals.save(proposal('propuesta-C1', 'C1'));
      assert.equal((await proposals.get('propuesta-C1'))?.status, 'pending');
      assert.equal((await proposals.list()).length, 1);
      assert.equal((await proposals.list('approved')).length, 0);
      assert.equal(await proposals.hasForCriterion('C1'), true);
      assert.equal(await proposals.hasForCriterion('C2'), false);
      assert.equal(await proposals.get('no-existe'), null);
    });

    it('no permite duplicar ids ni reemplazar una propuesta inexistente', async () => {
      const { proposals } = await factory();
      await proposals.save(proposal('propuesta-C1', 'C1'));
      await expectCode('proposal_exists', () => proposals.save(proposal('propuesta-C1', 'C1')));
      await expectCode('invalid_decision', () => proposals.replace(proposal('otra', 'C2')));
    });

    it('replace actualiza el estado de una propuesta existente', async () => {
      const { proposals } = await factory();
      const saved = await proposals.save(proposal('propuesta-C1', 'C1'));
      const approved = await proposals.replace({
        ...saved,
        status: 'approved',
        decidedAt: '2026-11-28T12:00:00.000Z',
        decidedBy: 'ana',
        decisionNote: 'revisado',
      });
      assert.equal((await proposals.get('propuesta-C1'))?.status, 'approved');
      assert.equal(approved.decidedBy, 'ana');
      assert.equal((await proposals.list('pending')).length, 0);
    });
  });
}
