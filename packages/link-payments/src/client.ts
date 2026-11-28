// Cliente de alto nivel: crea solicitudes con aprobación obligatoria, espera a
// que un humano apruebe, y lee estado y vencimiento. NUNCA aprueba por sí mismo:
// no existe método `approve`; la aprobación ocurre en la app de Link.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import {
  APPROVAL_WINDOW_MS,
  CARD_LIFETIME_MS,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_POLLS,
} from './constants.ts';
import { LinkPaymentsError } from './errors.ts';
import { createSpendLedger } from './limits.ts';
import type {
  CreateSpendRequestInput,
  LinkPayments,
  LinkPaymentsOptions,
  RetrieveOptions,
  SingleUseCard,
  SpendLedger,
  SpendRequest,
  WaitForApprovalOptions,
} from './types.ts';
import { assertValidCreateInput, assertValidRequestId } from './validation.ts';

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LinkPaymentsError('aborted', 'espera cancelada'));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: LinkPaymentsError): void => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error === undefined) resolve();
      else reject(error);
    };
    const onAbort = (): void => finish(new LinkPaymentsError('aborted', 'espera cancelada'));
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(), ms);
    if (signal?.aborted) finish(new LinkPaymentsError('aborted', 'espera cancelada'));
  });
}

export function createLinkPayments(options: LinkPaymentsOptions): LinkPayments {
  const clock = options.clock ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const approvalTimeoutMs = options.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  const maxPolls = options.maxPolls ?? MAX_POLLS;
  const ledger: SpendLedger | undefined = options.ledger ?? createSpendLedger();

  async function retrieve(id: string, retrieveOptions: RetrieveOptions = {}): Promise<SpendRequest> {
    assertValidRequestId(id);
    return options.executor.retrieve(id, retrieveOptions);
  }

  return {
    name: `link-payments(${options.executor.name})`,

    async create(input: CreateSpendRequestInput): Promise<SpendRequest> {
      assertValidCreateInput(input);
      return options.executor.create(input);
    },

    retrieve,

    async waitForApproval(id: string, waitOptions: WaitForApprovalOptions = {}): Promise<SpendRequest> {
      assertValidRequestId(id);
      const signal = waitOptions.signal;
      const interval = waitOptions.intervalMs ?? pollIntervalMs;
      const timeout = waitOptions.timeoutMs ?? approvalTimeoutMs;
      const limitPolls = waitOptions.maxPolls ?? maxPolls;
      if (!Number.isFinite(interval) || interval < 0) {
        throw new LinkPaymentsError('invalid_request', 'intervalMs debe ser >= 0');
      }
      if (!Number.isFinite(timeout) || timeout < 0) {
        throw new LinkPaymentsError('invalid_request', 'timeoutMs debe ser >= 0');
      }
      const start = clock();
      let polls = 0;

      for (;;) {
        if (signal?.aborted) throw new LinkPaymentsError('aborted', 'espera cancelada');
        const request = await options.executor.retrieve(id, { includeCard: waitOptions.includeCard === true });
        switch (request.status) {
          case 'approved':
          case 'completed':
            ledger?.record(request, clock());
            return request;
          case 'declined':
            throw new LinkPaymentsError('approval_denied', `la solicitud ${id} fue rechazada por el humano`);
          case 'canceled':
            throw new LinkPaymentsError('request_canceled', `la solicitud ${id} fue cancelada`);
          case 'expired':
            throw new LinkPaymentsError('request_expired', `la solicitud ${id} venció antes de la aprobación`);
          case 'failed':
            throw new LinkPaymentsError('request_failed', `la solicitud ${id} falló en Link`);
          case 'pending_approval':
          case 'unknown':
            break;
        }
        if (isApprovalWindowClosed(request, clock())) {
          throw new LinkPaymentsError('request_expired', `se agotaron los ${APPROVAL_WINDOW_MS / 60_000} min para aprobar ${id}`);
        }
        if (clock() - start >= timeout) {
          throw new LinkPaymentsError('approval_timeout', `no hubo aprobación en ${timeout / 1_000} s para ${id}`);
        }
        polls += 1;
        if (polls >= limitPolls) {
          throw new LinkPaymentsError('approval_timeout', `se agotaron ${limitPolls} sondeos esperando ${id}`);
        }
        await sleep(interval, signal);
      }
    },

    async getCard(id: string): Promise<SingleUseCard> {
      assertValidRequestId(id);
      const request = await options.executor.retrieve(id, { includeCard: true });
      if (request.card === undefined || (request.status !== 'approved' && request.status !== 'completed')) {
        const reason = request.status === 'pending_approval' ? 'aún no la aprueba el humano' : request.status;
        throw new LinkPaymentsError('card_unavailable', `tarjeta no disponible: ${reason}`);
      }
      if (isCardExpired(request.card, clock())) {
        throw new LinkPaymentsError('card_expired', `la tarjeta de ${id} venció después de ${CARD_LIFETIME_MS / 3_600_000} h`);
      }
      return request.card;
    },

    async cancel(id: string): Promise<SpendRequest> {
      assertValidRequestId(id);
      return options.executor.cancel(id);
    },

    async list(): Promise<SpendRequest[]> {
      return options.executor.list();
    },
  };
}

export function isCardExpired(card: SingleUseCard, now: number = Date.now()): boolean {
  const expires = Date.parse(card.expiresAt);
  if (Number.isNaN(expires)) throw new LinkPaymentsError('parse', 'expiresAt de la tarjeta no es válido');
  return now >= expires;
}

export function isApprovalWindowClosed(request: SpendRequest, now: number = Date.now()): boolean {
  const deadline = Date.parse(request.approvalDeadlineAt);
  return !Number.isNaN(deadline) && now >= deadline;
}

export function approvalTimeRemainingMs(request: SpendRequest, now: number = Date.now()): number {
  const deadline = Date.parse(request.approvalDeadlineAt);
  return Number.isNaN(deadline) ? 0 : Math.max(0, deadline - now);
}
