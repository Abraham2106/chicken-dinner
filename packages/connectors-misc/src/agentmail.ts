// Cliente fino para AgentMail: enviar y leer mensajes de un inbox.
// Documentación oficial: https://docs.agentmail.to/api-reference/inboxes/messages/send
//                        https://docs.agentmail.to/api-reference/inboxes/messages/list
//                        https://docs.agentmail.to/api-reference/inboxes/messages/get
// Base URL: https://api.agentmail.to/v0/
// Las credenciales se inyectan; el inbox_id se codifica como segmento de ruta.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonObject,
  segment,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
  type QueryValue,
} from './transport.ts';
import { asObject, optNumber, optString, optStringArray } from './values.ts';

export type AgentMailAddress = string | readonly string[];

export interface AgentMailSendRequest {
  readonly inboxId: string;
  readonly to: AgentMailAddress;
  readonly subject?: string;
  readonly text?: string;
  readonly html?: string;
  readonly cc?: AgentMailAddress;
  readonly bcc?: AgentMailAddress;
  readonly replyTo?: AgentMailAddress;
  readonly labels?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly trackOpens?: boolean;
}

export interface AgentMailSendResult {
  readonly messageId: string;
  readonly threadId: string;
}

export interface AgentMailListRequest {
  readonly inboxId: string;
  readonly limit?: number;
  readonly pageToken?: string;
  readonly labels?: readonly string[];
  readonly before?: string;
  readonly after?: string;
  readonly ascending?: boolean;
  readonly includeSpam?: boolean;
  readonly includeBlocked?: boolean;
  readonly includeUnauthenticated?: boolean;
  readonly includeTrash?: boolean;
  readonly from?: readonly string[];
  readonly to?: readonly string[];
  readonly subject?: readonly string[];
}

export interface AgentMailMessage {
  readonly inboxId: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly labels: readonly string[];
  readonly timestamp: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject?: string;
  readonly preview?: string;
  readonly text?: string;
  readonly html?: string;
  readonly extractedText?: string;
  readonly extractedHtml?: string;
  readonly inReplyTo?: string;
  readonly size?: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface AgentMailListResult {
  readonly count: number;
  readonly messages: readonly AgentMailMessage[];
  readonly nextPageToken?: string;
}

export type AgentMailClientOptions = ClientOptions;

function configOf(options: AgentMailClientOptions): ClientConfig {
  return {
    provider: 'agentmail',
    baseUrl: options.baseUrl ?? 'https://api.agentmail.to/v0',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function address(value: AgentMailAddress): string | string[] {
  return typeof value === 'string' ? value : [...value];
}

function mapMessage(raw: unknown, config: ClientConfig): AgentMailMessage {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'agentmail: mensaje inesperado', { provider: config.provider });
  }
  const inboxId = optString(object, 'inbox_id') ?? optString(object, 'inboxId');
  const threadId = optString(object, 'thread_id') ?? optString(object, 'threadId');
  const messageId = optString(object, 'message_id') ?? optString(object, 'messageId');
  const timestamp = optString(object, 'timestamp');
  const from = optString(object, 'from');
  const to = optStringArray(object, 'to');
  if (inboxId === undefined || threadId === undefined || messageId === undefined || timestamp === undefined
      || from === undefined || to === undefined) {
    throw new ConnectorError('malformed', 'agentmail: mensaje incompleto', { provider: config.provider });
  }
  return {
    inboxId,
    threadId,
    messageId,
    labels: optStringArray(object, 'labels') ?? [],
    timestamp,
    from,
    to,
    cc: optStringArray(object, 'cc'),
    bcc: optStringArray(object, 'bcc'),
    subject: optString(object, 'subject'),
    preview: optString(object, 'preview'),
    text: optString(object, 'text'),
    html: optString(object, 'html'),
    extractedText: optString(object, 'extracted_text') ?? optString(object, 'extractedText'),
    extractedHtml: optString(object, 'extracted_html') ?? optString(object, 'extractedHtml'),
    inReplyTo: optString(object, 'in_reply_to') ?? optString(object, 'inReplyTo'),
    size: optNumber(object, 'size'),
    createdAt: optString(object, 'created_at') ?? optString(object, 'createdAt'),
    updatedAt: optString(object, 'updated_at') ?? optString(object, 'updatedAt'),
  };
}

export class AgentMailClient {
  readonly #config: ClientConfig;

  constructor(options: AgentMailClientOptions) {
    this.#config = configOf(options);
  }

  async send(request: AgentMailSendRequest, signal?: AbortSignal): Promise<AgentMailSendResult> {
    if (request.inboxId.length === 0) {
      throw new ConnectorError('invalid_request', 'agentmail: inboxId vacío', { provider: 'agentmail' });
    }
    const body: Record<string, unknown> = { to: address(request.to) };
    if (request.subject !== undefined) body['subject'] = request.subject;
    if (request.text !== undefined) body['text'] = request.text;
    if (request.html !== undefined) body['html'] = request.html;
    if (request.cc !== undefined) body['cc'] = address(request.cc);
    if (request.bcc !== undefined) body['bcc'] = address(request.bcc);
    if (request.replyTo !== undefined) body['reply_to'] = address(request.replyTo);
    if (request.labels !== undefined) body['labels'] = [...request.labels];
    if (request.headers !== undefined) body['headers'] = { ...request.headers };
    if (request.trackOpens !== undefined) body['track_opens'] = request.trackOpens;

    const path = `/inboxes/${segment(request.inboxId, this.#config)}/messages/send`;
    const response = await send(this.#config, { method: 'POST', path, body, signal });
    assertSuccess(response, this.#config, 'agentmail send');
    const root = readJsonObject(response, this.#config, 'agentmail send');
    const messageId = optString(root, 'message_id') ?? optString(root, 'messageId');
    const threadId = optString(root, 'thread_id') ?? optString(root, 'threadId');
    if (messageId === undefined || threadId === undefined) {
      throw new ConnectorError('malformed', 'agentmail send: faltan ids de mensaje/hilo', { provider: 'agentmail' });
    }
    return { messageId, threadId };
  }

  async listMessages(request: AgentMailListRequest, signal?: AbortSignal): Promise<AgentMailListResult> {
    if (request.inboxId.length === 0) {
      throw new ConnectorError('invalid_request', 'agentmail: inboxId vacío', { provider: 'agentmail' });
    }
    const query: Record<string, QueryValue> = {};
    if (request.limit !== undefined) query['limit'] = request.limit;
    if (request.pageToken !== undefined) query['page_token'] = request.pageToken;
    if (request.labels !== undefined) query['labels'] = [...request.labels];
    if (request.before !== undefined) query['before'] = request.before;
    if (request.after !== undefined) query['after'] = request.after;
    if (request.ascending !== undefined) query['ascending'] = request.ascending;
    if (request.includeSpam !== undefined) query['include_spam'] = request.includeSpam;
    if (request.includeBlocked !== undefined) query['include_blocked'] = request.includeBlocked;
    if (request.includeUnauthenticated !== undefined) query['include_unauthenticated'] = request.includeUnauthenticated;
    if (request.includeTrash !== undefined) query['include_trash'] = request.includeTrash;
    if (request.from !== undefined) query['from'] = [...request.from];
    if (request.to !== undefined) query['to'] = [...request.to];
    if (request.subject !== undefined) query['subject'] = [...request.subject];

    const path = `/inboxes/${segment(request.inboxId, this.#config)}/messages`;
    const response = await send(this.#config, { method: 'GET', path, query, signal });
    assertSuccess(response, this.#config, 'agentmail list');
    const root = readJsonObject(response, this.#config, 'agentmail list');
    const count = optNumber(root, 'count');
    const rawMessages = root['messages'];
    if (count === undefined || !Array.isArray(rawMessages)) {
      throw new ConnectorError('malformed', 'agentmail list: respuesta incompleta', { provider: 'agentmail' });
    }
    return {
      count,
      messages: rawMessages.map((raw) => mapMessage(raw, this.#config)),
      nextPageToken: optString(root, 'next_page_token') ?? optString(root, 'nextPageToken'),
    };
  }

  async getMessage(inboxId: string, messageId: string, signal?: AbortSignal): Promise<AgentMailMessage> {
    if (inboxId.length === 0 || messageId.length === 0) {
      throw new ConnectorError('invalid_request', 'agentmail: inboxId/messageId vacío', { provider: 'agentmail' });
    }
    const path = `/inboxes/${segment(inboxId, this.#config)}/messages/${encodeURIComponent(messageId)}`;
    const response = await send(this.#config, { method: 'GET', path, signal });
    assertSuccess(response, this.#config, 'agentmail get');
    return mapMessage(readJsonObject(response, this.#config, 'agentmail get'), this.#config);
  }
}
