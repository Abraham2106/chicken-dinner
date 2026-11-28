// Flujo 402: desafío -> aprobación humana -> firma -> reintento con prueba.
// Un 500 o 429 NO genera una nueva prueba de pago: se conserva la ya enviada y
// se reenvía tal cual (https://fly.io/api/v1/mpp/openapi.json, respuestas 500/429).
// La aprobación inyectada es obligatoria y se exige antes de llamar al firmante.

import { Http402Error } from './errors.ts';
import { parsePaymentChallenge } from './challenge.ts';
import { getHeader } from './transport.ts';
import type { HttpRequest, HttpResponse, HttpTransport } from './transport.ts';
import { MPP_AUTHORIZATION_HEADER } from './mpp.ts';
import { X402_SIGNATURE_HEADER } from './x402.ts';
import { isRecord } from './util.ts';
import type {
  ApprovalContext,
  ApprovalFn,
  PaymentOutcome,
  PaymentProof,
  PayerFn,
  PaymentRequest,
  SessionBudget,
} from './types.ts';

export interface PaymentClientOptions {
  readonly transport: HttpTransport;
  readonly approval: ApprovalFn;
  readonly payer: PayerFn;
  readonly budget: SessionBudget;
  readonly x402Decimals?: number;
  readonly selectRequest?: (requests: readonly PaymentRequest[]) => PaymentRequest;
}

export interface PaymentClient {
  send(request: HttpRequest): Promise<PaymentOutcome>;
  pendingCount(): number;
}

interface PendingEntry {
  readonly retry: HttpRequest;
  readonly proofId: string;
}

const PAYMENT_HEADERS = new Set([X402_SIGNATURE_HEADER.toLowerCase(), MPP_AUTHORIZATION_HEADER.toLowerCase()]);

export function createPaymentClient(options: PaymentClientOptions): PaymentClient {
  if (typeof options.transport !== 'function') throw new Http402Error('invalid_option', 'se exige un transporte HTTP');
  if (typeof options.approval !== 'function') {
    throw new Http402Error('approval_required', 'se exige una función de aprobación humana');
  }
  if (typeof options.payer !== 'function') throw new Http402Error('invalid_option', 'se exige una función que firme el pago');
  if (options.budget === undefined || typeof options.budget.canSpend !== 'function') {
    throw new Http402Error('invalid_option', 'se exige un presupuesto de sesión');
  }

  const pending = new Map<string, PendingEntry>();

  function settle(key: string, response: HttpResponse, proofId: string): PaymentOutcome {
    if (response.status >= 200 && response.status < 300) {
      options.budget.commit(proofId);
      pending.delete(key);
      return { kind: 'ok', status: response.status, body: response.body, paid: true, proofId };
    }
    if (response.status === 402) {
      options.budget.release(proofId);
      pending.delete(key);
      throw new Http402Error('payment_rejected', 'el servidor rechazó la prueba de pago; no se pagó de nuevo', {
        status: 402,
        proofId,
      });
    }
    if (response.status === 500 || response.status === 429) {
      const retryAfter = getHeader(response, 'retry-after');
      const guidance =
        response.status === 500
          ? 'Fly.io no pudo confirmar el pago: reenvíe la misma prueba en un minuto o consulte el saldo en 15 minutos antes de pagar de nuevo.'
          : `Demasiadas solicitudes: espere ${retryAfter ?? 'un momento'} y reenvíe la misma prueba; no pague de nuevo.`;
      return { kind: 'unconfirmed', status: response.status, body: response.body, proofId, guidance };
    }
    options.budget.release(proofId);
    pending.delete(key);
    throw new Http402Error('api_error', `la API respondió ${response.status} tras el pago`, {
      status: response.status,
      proofId,
    });
  }

  async function resend(key: string, entry: PendingEntry): Promise<PaymentOutcome> {
    let response: HttpResponse;
    try {
      response = await options.transport(entry.retry);
    } catch (cause) {
      throw new Http402Error('transport', `fallo al reenviar la prueba ${entry.proofId}`, {
        cause,
        proofId: entry.proofId,
      });
    }
    return settle(key, response, entry.proofId);
  }

  return {
    async send(request: HttpRequest): Promise<PaymentOutcome> {
      const key = requestKey(request);
      const waiting = pending.get(key);
      if (waiting !== undefined) return resend(key, waiting);

      let first: HttpResponse;
      try {
        first = await options.transport(request);
      } catch (cause) {
        throw new Http402Error('transport', 'fallo de red en la petición inicial', { cause });
      }
      if (first.status !== 402) {
        if (first.status >= 200 && first.status < 300) {
          return { kind: 'ok', status: first.status, body: first.body, paid: false, proofId: null };
        }
        throw new Http402Error('api_error', `la API respondió ${first.status} antes de pedir pago`, {
          status: first.status,
        });
      }

      const parsed = parsePaymentChallenge(first, {
        targetUrl: request.url,
        ...(options.x402Decimals === undefined ? {} : { x402Decimals: options.x402Decimals }),
      });
      const chosen = choose(parsed.requests, options.selectRequest);

      // El tope se comprueba antes de molestar al humano y antes de firmar:
      // una oferta que no cabe en el presupuesto nunca debe aprobarse.
      if (!options.budget.canSpend(chosen.currency, chosen.amountMinor)) {
        throw new Http402Error('budget_exceeded', `tope de gasto por sesión alcanzado para ${chosen.currency}`, {
          status: 402,
        });
      }

      const context: ApprovalContext = { resourceUrl: request.url, budget: options.budget.snapshot() };
      await requireApproval(options.approval, chosen, context);
      const proof = await requirePayer(options.payer, chosen);
      options.budget.reserve(proof.id, chosen.currency, chosen.amountMinor);

      const retry: HttpRequest = {
        method: request.method,
        url: request.url,
        headers: { ...request.headers, [proof.headerName]: proof.headerValue },
        ...(request.body === undefined ? {} : { body: request.body }),
      };
      pending.set(key, { retry, proofId: proof.id });

      let paid: HttpResponse;
      try {
        paid = await options.transport(retry);
      } catch (cause) {
        throw new Http402Error('transport', `fallo de red al pagar (prueba ${proof.id})`, {
          cause,
          proofId: proof.id,
        });
      }
      return settle(key, paid, proof.id);
    },
    pendingCount() {
      return pending.size;
    },
  };
}

async function requireApproval(fn: ApprovalFn, request: PaymentRequest, context: ApprovalContext): Promise<void> {
  let decision: unknown;
  try {
    decision = await fn(request, context);
  } catch (cause) {
    throw new Http402Error('approval_denied', 'el aprobador humano falló', { cause });
  }
  if (decision !== true) throw new Http402Error('approval_denied', 'se exige aprobación humana explícita antes de pagar');
}

async function requirePayer(fn: PayerFn, request: PaymentRequest): Promise<PaymentProof> {
  let value: unknown;
  try {
    value = await fn(request);
  } catch (cause) {
    throw new Http402Error('payment_failed', 'el proveedor de pago no pudo firmar', { cause });
  }
  if (!isRecord(value)) throw new Http402Error('invalid_proof', 'la prueba de pago no es un objeto');
  const id = value['id'];
  const scheme = value['scheme'];
  const headerName = value['headerName'];
  const headerValue = value['headerValue'];
  if (typeof id !== 'string' || id.length === 0) throw new Http402Error('invalid_proof', 'la prueba de pago no tiene id');
  if (scheme !== request.scheme) throw new Http402Error('invalid_proof', 'el esquema de la prueba no coincide con el desafío');
  const expected = request.scheme === 'x402' ? X402_SIGNATURE_HEADER : MPP_AUTHORIZATION_HEADER;
  if (typeof headerName !== 'string' || headerName.toLowerCase() !== expected.toLowerCase()) {
    throw new Http402Error('invalid_proof', 'la cabecera de la prueba no es la esperada');
  }
  if (typeof headerValue !== 'string' || headerValue.length === 0) {
    throw new Http402Error('invalid_proof', 'la prueba de pago está vacía');
  }
  return { id, scheme: request.scheme, headerName: expected, headerValue };
}

function choose(
  requests: readonly PaymentRequest[],
  select: ((requests: readonly PaymentRequest[]) => PaymentRequest) | undefined,
): PaymentRequest {
  const first = requests[0];
  if (first === undefined) throw new Http402Error('invalid_challenge', 'el desafío no ofrece pagos');
  if (select === undefined) return first;
  const chosen = select(requests);
  if (!requests.includes(chosen)) {
    throw new Http402Error('invalid_challenge', 'la selección devolvió una oferta fuera del desafío');
  }
  return chosen;
}

function requestKey(request: HttpRequest): string {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    const lower = name.toLowerCase();
    if (!PAYMENT_HEADERS.has(lower)) headers[lower] = value;
  }
  return JSON.stringify({ method: request.method, url: request.url, body: request.body ?? null, headers });
}
