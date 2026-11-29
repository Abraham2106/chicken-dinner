import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { BondSnapshot } from '../../standing-core/src/index.ts';
import { hasFileError, publishPrivateFile } from '../../standing-ports/src/local-file.ts';
import { isAgent, isRecord } from './config.ts';
import type { HostTrace } from './host.ts';
import type { WalletSnapshot } from './wallet.ts';
import type { SavedClock } from './sleep-cycle.ts';

export interface StandingState {
  version: 1;
  host: BondSnapshot;
  walletBonds: BondSnapshot;
  wallets: Record<string, WalletSnapshot>;
  continuity: { relation: string; text: string; id: string; origin?: 'real' | 'simulated' }[];
  journal: string[];
  requests: Record<string, { fingerprint: string; trace?: HostTrace }>;
  lastClock?: SavedClock;
  sleepInProgress?: boolean;
}

export const emptyStandingState = (): StandingState => ({
  version: 1,
  host: { version: 1, events: [], pruned: [] },
  walletBonds: { version: 1, events: [], pruned: [] },
  wallets: {},
  continuity: [],
  journal: [],
  requests: {},
});

export function createFileStateStore(stateDir: string) {
  const path = join(stateDir, 'standing-state.json');
  return {
    async load(): Promise<StandingState> {
      try {
        const value: unknown = JSON.parse(await readFile(path, 'utf8'));
        if (!isRecord(value) || value.version !== 1 || !isRecord(value.host) || !isRecord(value.walletBonds) ||
            !isRecord(value.wallets) || !Object.values(value.wallets).every((wallet) =>
              isRecord(wallet) && Array.isArray(wallet.approvedPurchases) && wallet.approvedPurchases.every((purchase) =>
                isRecord(purchase) && isAgent(purchase.counterparty) && typeof purchase.interactionId === 'string' &&
                typeof purchase.amountUsd === 'number' && Number.isFinite(purchase.amountUsd) && typeof purchase.approvalRef === 'string') &&
              Array.isArray(wallet.approvalRequired) && wallet.approvalRequired.every(isAgent)) ||
            !Array.isArray(value.continuity) || !value.continuity.every((entry) => isRecord(entry) &&
              typeof entry.relation === 'string' && typeof entry.text === 'string' && typeof entry.id === 'string' &&
              (entry.origin === undefined || entry.origin === 'real' || entry.origin === 'simulated')) ||
            !Array.isArray(value.journal) || !value.journal.every((line) => typeof line === 'string') ||
            !isRecord(value.requests) || !Object.values(value.requests).every((entry) => isRecord(entry) &&
              typeof entry.fingerprint === 'string' && (entry.trace === undefined || (isRecord(entry.trace) &&
              typeof entry.trace.interactionId === 'string' && Array.isArray(entry.trace.steps)))) ||
            (value.sleepInProgress !== undefined && typeof value.sleepInProgress !== 'boolean') ||
            (value.lastClock !== undefined && (!isRecord(value.lastClock) || typeof value.lastClock.wallMs !== 'number' ||
              !Number.isFinite(value.lastClock.wallMs) || typeof value.lastClock.bootId !== 'string' ||
              typeof value.lastClock.monotonicNs !== 'string' || !/^\d+$/.test(value.lastClock.monotonicNs) ||
              typeof value.lastClock.pid1StartTicks !== 'string' || !/^\d+$/.test(value.lastClock.pid1StartTicks)))) {
          throw new Error('formato inválido');
        }
        return value as unknown as StandingState;
      } catch (error) {
        if (hasFileError(error, 'ENOENT')) return emptyStandingState();
        throw new Error(`${path}: no se pudo cargar el estado`, { cause: error });
      }
    },
    async save(state: StandingState): Promise<void> {
      await mkdir(stateDir, { recursive: true, mode: 0o700 });
      await publishPrivateFile(path, JSON.stringify(state));
    },
  };
}
