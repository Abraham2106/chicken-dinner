// Adapter de referencia en memoria para el historial de fallos y las propuestas.
// No persiste: sirve para tests y como ejemplo de implementación de los puertos.

import { ScorerError } from './errors.ts';
import type { FailureLedger, FailureRecord, Proposal, ProposalStatus, ProposalStore } from './types.ts';

function copyFailure(failure: FailureRecord): FailureRecord {
  return { ...failure, evidence: [...failure.evidence] };
}

function copyProposal(proposal: Proposal): Proposal {
  return { ...proposal, runIds: [...proposal.runIds] };
}

export class MemoryFailureLedger implements FailureLedger {
  private readonly failures = new Map<string, FailureRecord>();

  async record(failure: FailureRecord): Promise<void> {
    if (typeof failure?.id !== 'string' || failure.id.length === 0) {
      throw new ScorerError('invalid_run', 'fallo sin id');
    }
    this.failures.set(failure.id, copyFailure(failure));
  }

  async list(criterionId?: string): Promise<readonly FailureRecord[]> {
    return [...this.failures.values()]
      .filter((failure) => criterionId === undefined || failure.criterionId === criterionId)
      .map(copyFailure);
  }

  get size(): number {
    return this.failures.size;
  }
}

export class MemoryProposalStore implements ProposalStore {
  private readonly proposals = new Map<string, Proposal>();

  async save(proposal: Proposal): Promise<Proposal> {
    if (typeof proposal?.id !== 'string' || proposal.id.length === 0) {
      throw new ScorerError('invalid_decision', 'propuesta sin id');
    }
    if (this.proposals.has(proposal.id)) {
      throw new ScorerError('proposal_exists', `ya existe la propuesta ${proposal.id}`);
    }
    this.proposals.set(proposal.id, copyProposal(proposal));
    return copyProposal(proposal);
  }

  async get(id: string): Promise<Proposal | null> {
    const proposal = this.proposals.get(id);
    return proposal === undefined ? null : copyProposal(proposal);
  }

  async list(status?: ProposalStatus): Promise<readonly Proposal[]> {
    return [...this.proposals.values()]
      .filter((proposal) => status === undefined || proposal.status === status)
      .map(copyProposal);
  }

  async hasForCriterion(criterionId: string): Promise<boolean> {
    return [...this.proposals.values()].some((proposal) => proposal.criterionId === criterionId);
  }

  async replace(proposal: Proposal): Promise<Proposal> {
    if (!this.proposals.has(proposal.id)) {
      throw new ScorerError('invalid_decision', `no existe la propuesta ${proposal.id}`);
    }
    this.proposals.set(proposal.id, copyProposal(proposal));
    return copyProposal(proposal);
  }
}
