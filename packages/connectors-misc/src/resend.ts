// Cliente fino para el endpoint `POST /emails` de Resend.
// Documentación oficial: https://resend.com/docs/api-reference/emails/send-email
// La cabecera opcional Idempotency-Key se pasa explícitamente para evitar
// correos duplicados; la credencial nunca se registra en logs.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonObject,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
} from './transport.ts';
import { optString } from './values.ts';

export type ResendAddress = string | readonly string[];

export interface ResendTag {
  readonly name: string;
  readonly value: string;
}

export interface ResendAttachment {
  readonly filename: string;
  readonly content?: string;
  readonly path?: string;
  readonly contentType?: string;
  readonly contentId?: string;
}

export interface ResendSendEmailRequest {
  readonly from: string;
  readonly to: ResendAddress;
  readonly subject: string;
  readonly html?: string;
  readonly text?: string;
  readonly cc?: ResendAddress;
  readonly bcc?: ResendAddress;
  readonly replyTo?: ResendAddress;
  readonly scheduledAt?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly tags?: readonly ResendTag[];
  readonly attachments?: readonly ResendAttachment[];
  readonly idempotencyKey?: string;
}

export interface ResendSendEmailResult {
  readonly id: string;
}

export type ResendClientOptions = ClientOptions;

function configOf(options: ResendClientOptions): ClientConfig {
  return {
    provider: 'resend',
    baseUrl: options.baseUrl ?? 'https://api.resend.com',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function address(value: ResendAddress): string | string[] {
  return typeof value === 'string' ? value : [...value];
}

export class ResendClient {
  readonly #config: ClientConfig;

  constructor(options: ResendClientOptions) {
    this.#config = configOf(options);
  }

  async sendEmail(request: ResendSendEmailRequest, signal?: AbortSignal): Promise<ResendSendEmailResult> {
    if (request.from.length === 0 || request.subject.length === 0) {
      throw new ConnectorError('invalid_request', 'resend: from/subject vacíos', { provider: 'resend' });
    }
    if (request.idempotencyKey !== undefined && (request.idempotencyKey.length === 0 || request.idempotencyKey.length > 256)) {
      throw new ConnectorError('invalid_request', 'resend: Idempotency-Key inválida', { provider: 'resend' });
    }
    const body: Record<string, unknown> = {
      from: request.from,
      to: address(request.to),
      subject: request.subject,
    };
    if (request.html !== undefined) body['html'] = request.html;
    if (request.text !== undefined) body['text'] = request.text;
    if (request.cc !== undefined) body['cc'] = address(request.cc);
    if (request.bcc !== undefined) body['bcc'] = address(request.bcc);
    if (request.replyTo !== undefined) body['reply_to'] = address(request.replyTo);
    if (request.scheduledAt !== undefined) body['scheduled_at'] = request.scheduledAt;
    if (request.headers !== undefined) body['headers'] = { ...request.headers };
    if (request.tags !== undefined) body['tags'] = request.tags.map((tag) => ({ ...tag }));
    if (request.attachments !== undefined) {
      body['attachments'] = request.attachments.map((attachment) => {
        const mapped: Record<string, unknown> = { filename: attachment.filename };
        if (attachment.content !== undefined) mapped['content'] = attachment.content;
        if (attachment.path !== undefined) mapped['path'] = attachment.path;
        if (attachment.contentType !== undefined) mapped['content_type'] = attachment.contentType;
        if (attachment.contentId !== undefined) mapped['content_id'] = attachment.contentId;
        return mapped;
      });
    }
    const headers: Record<string, string> = {};
    if (request.idempotencyKey !== undefined) headers['idempotency-key'] = request.idempotencyKey;

    const response = await send(this.#config, { method: 'POST', path: '/emails', body, headers, signal });
    assertSuccess(response, this.#config, 'resend sendEmail');
    const root = readJsonObject(response, this.#config, 'resend sendEmail');
    const id = optString(root, 'id');
    if (id === undefined) {
      throw new ConnectorError('malformed', 'resend sendEmail: falta id', { provider: 'resend' });
    }
    return { id };
  }
}
