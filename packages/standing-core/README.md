# @chicken-dinner/standing-core

Standing’s deterministic core is pure TypeScript with no package dependencies or network I/O.

## API

`src/index.ts` exports the domain types, `applyRule`, `DEFAULT_PARAMS`, `BondStore`, `replay`, tier and spending-limit helpers, reproducible counterparty selection, consolidation, network diffs, and journal formatting.

```ts
import { BondStore, DEFAULT_PARAMS } from '@chicken-dinner/standing-core';

const bonds = new BondStore(DEFAULT_PARAMS);
bonds.append({
  id: 'evt-1', at: '2026-11-28T12:00:00.000Z',
  from: { agentId: 'agent-A', ownerId: 'alice' },
  to: { agentId: 'agent-B', ownerId: 'bob' },
  fromOwner: 'alice', toOwner: 'bob', origin: 'real',
  cause: 'the result was adopted and the interaction succeeded',
  kind: 'interaction', adopted: 1, outcome: 0.9, failed: 0,
});
const bond = bonds.get('agent-A', 'agent-B');
```

`BondStore` derives the weight `W` by replaying events. JSON snapshots contain events and pruned relationship keys. A new directed relationship starts at zero and belongs to the target agent’s `ownerId`. `recalculationCount` counts recalculations triggered by appends.

A `human-correction` sets `W` to the supplied value and stays in the event history. A `continuity-flag` counts as a failure without adoption. Consolidation appends time-based decay and marks relationships below the pruning threshold while retaining their history. The caller persists snapshots.

`chooseCounterparty` takes a PRNG. `mulberry32(seed)` produces a reproducible sequence. At the exploration rate, selection is uniform among candidates below `knownThreshold` when any exist. Otherwise it selects the highest `W`.

## Provisional parameters

`DEFAULT_PARAMS` uses η0=0.05, η+=0.15, η−=0.6, λ=0.01, a pruning threshold of 0.02, and an exploration rate of 0.1. Tier `new` starts at 0 and `known` at 0.35. The cap in USD has a floor of 1, a ceiling of 20, and an exponent of 2. These values require production calibration (PA-03).

## Difference from the thesis

The rule in *Wired Together* uses the absolute reward, so a failed interaction can strengthen a relationship. Standing uses relationships to govern permissions and spending. In Standing, a failed event produces no reinforcement, so its penalty and decay can only hold or lower `W` (ADR-005). Failure takes precedence when an event has both `adopted: 1` and `failed: 1`.

## Limits

The core implements the in-memory policy and event store. Host and port packages provide invitations, semantic continuity, payment integrations, Box journaling, checkpoints, and persistence.
