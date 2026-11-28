// Adapter real: ejecutor de solicitudes de gasto sobre el gateway de Sprites.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments
// El gateway inyecta el token de Link, así que en modo gateway nunca se añade
// Authorization. La aprobación SIEMPRE se pide (`request_approval: true`): este
// adapter no expone ninguna operación para aprobar una compra.

import { isLinkPaymentsError, LinkPaymentsError } from './errors.ts';
import { parseSpendRequest, parseSpendRequestList } from './parse.ts';
import {
  assertNoAuthorization,
  assertStatus,
  fetchTransport,
  gatewayBaseUrl,
  jsonRequestHeaders,
  parseJsonBody,
  spendRequestsUrl,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from './transport.ts';
import type { CreateSpendRequestInput, SpendRequest, SpendRequestExecutor } from './types.ts';
import { assertValidConnectionId, assertValidCreateInput, assertValidRequestId } from './validation.ts';

export type GatewayMode = 'gateway' | 'direct';

export interface GatewayExecutorOptions {
  // connectionId del connector "Link Agent Payments" del dashboard de Sprites.
  connectionId?: string;
  // Solo para modo directo/desarrollo: sustituye la URL completa del gateway.
  baseUrl?: string;
  transport?: HttpTransport;
  mode?: GatewayMode;
  // En modo directo, el llamador inyecta el valor del header. Nunca se guarda
  // ni se imprime: es una función, no una constante en el código.
  authorization?: () => string;
}

export function createGatewayExecutor(options: GatewayExecutorOptions): SpendRequestExecutor {
  const mode = options.mode ?? 'gateway';
  if (options.baseUrl === undefined && options.connectionId === undefined) {
    throw new LinkPaymentsError('invalid_request', 'se requiere connectionId o baseUrl');
  }
  if (mode === 'gateway' && options.baseUrl === undefined) {
    assertValidConnectionId(options.connectionId as string);
  }
  const base = options.baseUrl ?? gatewayBaseUrl(options.connectionId as string);
  const transport = options.transport ?? fetchTransport;
  const requestsUrl = spendRequestsUrl(base);

  async function send(request: HttpRequest, context: string): Promise<unknown> {
    if (mode === 'gateway') {
      assertNoAuthorization(request.headers);
    } else if (options.authorization !== undefined) {
      const value = options.authorization();
      if (value.length > 0) request.headers['authorization'] = value;
    }
    let response: HttpResponse;
    try {
      response = await transport(request);
    } catch (error) {
      // Un fallo de red nunca se convierte en "no hay solicitudes".
      if (isLinkPaymentsError(error)) throw error;
      throw new LinkPaymentsError('transport', `fallo de transporte al ${context}`, { cause: error });
    }
    return parseJsonBody(assertStatus(response, context), context);
  }

  return {
    name: mode === 'gateway' ? 'link-gateway' : 'link-direct',

    async create(input: CreateSpendRequestInput): Promise<SpendRequest> {
      assertValidCreateInput(input);
      const body = JSON.stringify({
        merchant_name: input.merchant.name,
        merchant_url: input.merchant.url,
        amount: input.amountCents,
        currency: input.currency,
        context: input.context,
        request_approval: true,
        test: input.test === true,
      });
      const raw = await send(
        {
          method: 'POST',
          url: requestsUrl,
          headers: jsonRequestHeaders(true),
          body,
        },
        'crear solicitud de gasto',
      );
      return parseSpendRequest(raw);
    },

    async retrieve(id: string, retrieveOptions = {}): Promise<SpendRequest> {
      assertValidRequestId(id);
      const url = new URL(requestsUrl);
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(id)}`;
      if (retrieveOptions.includeCard === true) url.searchParams.set('include', 'card');
      const raw = await send(
        { method: 'GET', url: url.toString(), headers: jsonRequestHeaders(false) },
        'leer solicitud de gasto',
      );
      return parseSpendRequest(raw);
    },

    async cancel(id: string): Promise<SpendRequest> {
      assertValidRequestId(id);
      const url = new URL(requestsUrl);
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(id)}/cancel`;
      const raw = await send(
        { method: 'POST', url: url.toString(), headers: jsonRequestHeaders(true), body: '{}' },
        'cancelar solicitud de gasto',
      );
      return parseSpendRequest(raw);
    },

    async list(): Promise<SpendRequest[]> {
      const raw = await send({ method: 'GET', url: requestsUrl, headers: jsonRequestHeaders(false) }, 'listar solicitudes');
      return parseSpendRequestList(raw);
    },
  };
}
