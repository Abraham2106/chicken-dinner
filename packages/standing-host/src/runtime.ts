import { createHash } from 'node:crypto';
import { BondStore, DEFAULT_PARAMS } from '../../standing-core/src/index.ts';
import {
  createFileInvitePort, createMemoryContinuityPort, createMemoryPaymentsPort, createMemoryWorkerPort,
  formatJournalLine, parseCorrections, type JournalPort, type ServiceCatalog, type SleepPort,
} from '../../standing-ports/src/index.ts';
import type { AgentRef } from '../../standing-core/src/index.ts';
import type { ClockSource } from '../../sprite-runtime/src/index.ts';
import { createStandingFlow, type HostRequest, type HostPorts } from './host.ts';
import { createFileStateStore } from './state.ts';
import { RequestError } from './transport.ts';
import { createSleepCycle } from './sleep-cycle.ts';

const params = { ...DEFAULT_PARAMS, cap: { floor: 1, ceiling: 20, exponent: 2, currency: 'USD' } };

export async function createPersistentHost(options: {
  stateDir: string; agent: AgentRef; services: ServiceCatalog;
  ports?: Partial<Omit<HostPorts, 'invite'>>;
  sleep?: SleepPort;
  clock?: ClockSource;
}) {
  const disk = createFileStateStore(options.stateDir);
  let state = await disk.load();
  try {
    new BondStore(params, state.host);
    new BondStore(params, state.walletBonds);
  } catch (error) {
    throw new Error('standing-state.json: invalid relationship data', { cause: error });
  }
  const invite = await createFileInvitePort(options);
  const live = options.ports ?? {};
  const hasExternalPorts = Object.keys(live).length > 0;
  const sleepCycle = options.sleep ? createSleepCycle({ previous: state.lastClock, source: options.clock }) : undefined;
  if (sleepCycle && !state.lastClock) {
    state = { ...state, lastClock: sleepCycle.snapshot() };
    await disk.save(state);
  }
  const worker = createMemoryWorkerPort(Object.fromEntries(Object.keys(options.services).map((service) =>
    [service, [`Simulated result for ${service}`]])));
  let tail: Promise<unknown> = Promise.resolve();
  const rates = new Map<string, { until: number; count: number }>();

  function journalFor(lines: string[]): JournalPort {
    return live.journal ?? {
      async append(entry) { lines.push(formatJournalLine({ ...entry, origin: 'simulated' })); },
      async read() { return lines.slice(); },
      async readCorrections() { return parseCorrections(lines); },
    };
  }

  async function consolidateIfNeeded(now: Date) {
    if (!sleepCycle || !options.sleep) return;
    if (state.sleepInProgress) throw new RequestError(503, 'consolidation_needs_reconciliation');
    if (!sleepCycle.needsConsolidation()) return;
    const pending = { ...state, sleepInProgress: true };
    await disk.save(pending);
    state = pending;
    const store = new BondStore(params, state.host);
    const journal = state.journal.slice();
    const finding = await sleepCycle.consolidate({
      store, journal: journalFor(journal), sleep: options.sleep, now: () => now, params,
    });
    const completed = { ...state, host: store.snapshot(), journal, sleepInProgress: false, lastClock: sleepCycle.snapshot() };
    await disk.save(completed);
    state = completed;
    sleepCycle.complete(finding);
  }

  async function handle(request: HostRequest) {
    const token = request.token ?? '';
    const now = new Date(options.clock?.wallMs() ?? Date.now());
    const checked = await invite.verify(token, { service: request.service, now });
    if (!checked.ok || request.visitor.ownerId === options.agent.ownerId || checked.invite.ownerId !== request.visitor.ownerId ||
        checked.invite.agentId !== request.visitor.agentId) throw new RequestError(403, 'invitation_rejected');

    const tokenHash = createHash('sha256').update(token).digest('hex');
    for (const [key, rate] of rates) {
      if (rate.until <= now.getTime()) rates.delete(key);
    }
    const rate = rates.get(tokenHash) ?? { until: now.getTime() + 60_000, count: 0 };
    rates.set(tokenHash, rate);
    if (++rate.count > 60) throw new RequestError(429, 'invitation_rate_limit');
    await consolidateIfNeeded(now);

    const visitorKey = JSON.stringify([request.visitor.ownerId, request.visitor.agentId]);
    const key = JSON.stringify([visitorKey, request.interactionId]);
    const fingerprint = createHash('sha256').update(JSON.stringify([
      key, tokenHash, request.service, request.requestText, request.adopted, request.requestedTool, request.amountUsd,
    ])).digest('hex');
    const previous = state.requests[key];
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new RequestError(409, 'interaction_conflict');
      if (!previous.trace) throw new RequestError(409, 'interaction_needs_reconciliation');
      return previous.trace;
    }

    // With external ports, a failed request can still have provider-side effects.
    // Record the attempt first so a retry cannot repeat an uncertain operation.
    if (hasExternalPorts) {
      const pending = { ...state, requests: { ...state.requests, [key]: { fingerprint } } };
      await disk.save(pending);
      state = pending;
    }
    const draft = structuredClone(state);
    const hostStore = new BondStore(params, draft.host);
    const walletStore = new BondStore(params, draft.walletBonds);
    const memory = createMemoryContinuityPort();
    if (!live.continuity) {
      for (const { relation, text, id, origin } of draft.continuity) {
        if (origin !== 'real') await memory.remember(relation, text, id);
      }
    }
    const journal = journalFor(draft.journal);
    const payments = createMemoryPaymentsPort(() => 'approved');
    const flow = createStandingFlow({
      host: {
        hostAgent: options.agent, params, store: hostStore, clock: () => now,
        continuityThreshold: 0.72, serviceCatalog: options.services, journalOrigin: live.journal ? 'real' : 'simulated',
        ports: {
          ...live,
          invite: { issue: invite.issue, async verify() { return checked; } },
          worker: live.worker ?? worker, journal,
          continuity: {
            check(relation, text, threshold) {
              if (!live.continuity) return memory.check(relation, text, threshold);
              const ids = draft.continuity.filter((entry) => entry.origin === 'real' && entry.relation === relation).map((entry) => entry.id);
              return live.continuity.check(relation, text, threshold, ids);
            },
            async remember(relation, text, id) {
              await live.continuity?.remember(relation, text, id);
              draft.continuity.push({ relation, text, id, origin: live.continuity ? 'real' : 'simulated' });
            },
          },
          judge: live.judge ?? { async judge() { return { r: 0.8, failed: false, rationale: 'Judgment from the local double', origin: 'simulated' }; } },
          reasoner: live.reasoner ?? { async reason() { return { text: 'Summary from the local double', origin: 'simulated' }; } },
        },
      },
      wallet: {
        payerAgent: request.visitor, params, store: walletStore, journal,
        payments: {
          async requestApproval(input) {
            const result = await payments.requestApproval(input);
            return { ...result, ref: `${fingerprint}-${result.ref}` };
          },
          async recordAutoPayment(input) {
            const result = await payments.recordAutoPayment(input);
            return { ...result, ref: `${fingerprint}-${result.ref}` };
          },
        },
        snapshot: draft.wallets[visitorKey],
      },
    });
    const trace = await flow.handleRequest(request);
    draft.host = hostStore.snapshot();
    draft.walletBonds = walletStore.snapshot();
    draft.wallets[visitorKey] = flow.wallet.snapshot();
    draft.requests[key] = { fingerprint, trace };
    if (sleepCycle) draft.lastClock = sleepCycle.snapshot();
    await disk.save(draft);
    state = draft;
    return trace;
  }

  return {
    handleRequest(request: HostRequest) {
      const next = tail.then(() => handle(request));
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
