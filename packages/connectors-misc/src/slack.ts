// Cliente fino para dos métodos del Web API de Slack:
//   chat.postMessage  https://docs.slack.dev/reference/methods/chat.postMessage
//   conversations.history https://docs.slack.dev/reference/methods/conversations.history
// Slack devuelve HTTP 200 con `{"ok": false, "error": "..."}`; esos casos se
// convierten en ConnectorError. Sólo se usan estos dos métodos.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonObject,
  redactSecrets,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
  type QueryValue,
} from './transport.ts';
import { asObject, optBoolean, optNumber, optString, optStringArray } from './values.ts';

export interface SlackPostMessageRequest {
  readonly channel: string;
  readonly text?: string;
  readonly blocks?: readonly Record<string, unknown>[];
  readonly threadTs?: string;
  readonly replyBroadcast?: boolean;
  readonly mrkdwn?: boolean;
  readonly unfurlLinks?: boolean;
  readonly unfurlMedia?: boolean;
  readonly username?: string;
  readonly iconEmoji?: string;
  readonly iconUrl?: string;
  readonly parse?: 'full' | 'none';
}

export interface SlackPostMessageResult {
  readonly ok: true;
  readonly channel: string;
  readonly ts: string;
  readonly text?: string;
}

export interface SlackHistoryRequest {
  readonly channel: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly oldest?: string;
  readonly latest?: string;
  readonly inclusive?: boolean;
  readonly includeAllMetadata?: boolean;
}

export interface SlackMessage {
  readonly type: string;
  readonly ts: string;
  readonly text?: string;
  readonly user?: string;
  readonly botId?: string;
  readonly subtype?: string;
  readonly threadTs?: string;
  readonly replyCount?: number;
  readonly reactions?: readonly { readonly name: string; readonly count: number }[];
}

export interface SlackHistoryResult {
  readonly ok: true;
  readonly messages: readonly SlackMessage[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
  readonly pinCount?: number;
}

export type SlackClientOptions = ClientOptions;

function configOf(options: SlackClientOptions): ClientConfig {
  return {
    provider: 'slack',
    baseUrl: options.baseUrl ?? 'https://slack.com/api',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
  };
}

function assertSlackOk(root: Record<string, unknown>, config: ClientConfig, context: string): void {
  if (root['ok'] === true) return;
  const error = optString(root, 'error') ?? 'respuesta sin ok=true';
  throw new ConnectorError('api_error', `slack ${context}: ${redactSecrets(error, config)}`, {
    provider: config.provider,
  });
}

function mapMessage(raw: unknown, config: ClientConfig): SlackMessage {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'slack history: mensaje inesperado', { provider: config.provider });
  }
  const type = optString(object, 'type');
  const ts = optString(object, 'ts');
  if (type === undefined || ts === undefined) {
    throw new ConnectorError('malformed', 'slack history: mensaje incompleto', { provider: config.provider });
  }
  const reactions: { name: string; count: number }[] = [];
  if (Array.isArray(object['reactions'])) {
    for (const rawReaction of object['reactions']) {
      const reaction = asObject(rawReaction);
      const name = reaction === null ? undefined : optString(reaction, 'name');
      const count = reaction === null ? undefined : optNumber(reaction, 'count');
      if (name !== undefined && count !== undefined) reactions.push({ name, count });
    }
  }
  return {
    type,
    ts,
    text: optString(object, 'text'),
    user: optString(object, 'user'),
    botId: optString(object, 'bot_id') ?? optString(object, 'botId'),
    subtype: optString(object, 'subtype'),
    threadTs: optString(object, 'thread_ts') ?? optString(object, 'threadTs'),
    replyCount: optNumber(object, 'reply_count') ?? optNumber(object, 'replyCount'),
    reactions: reactions.length === 0 ? undefined : reactions,
  };
}

export class SlackClient {
  readonly #config: ClientConfig;

  constructor(options: SlackClientOptions) {
    this.#config = configOf(options);
  }

  async postMessage(request: SlackPostMessageRequest, signal?: AbortSignal): Promise<SlackPostMessageResult> {
    if (request.channel.length === 0) {
      throw new ConnectorError('invalid_request', 'slack postMessage: channel vacío', { provider: 'slack' });
    }
    if (request.text === undefined && request.blocks === undefined) {
      throw new ConnectorError('invalid_request', 'slack postMessage: se requiere text o blocks', {
        provider: 'slack',
      });
    }
    const body: Record<string, unknown> = { channel: request.channel };
    if (request.text !== undefined) body['text'] = request.text;
    if (request.blocks !== undefined) body['blocks'] = request.blocks.map((block) => ({ ...block }));
    if (request.threadTs !== undefined) body['thread_ts'] = request.threadTs;
    if (request.replyBroadcast !== undefined) body['reply_broadcast'] = request.replyBroadcast;
    if (request.mrkdwn !== undefined) body['mrkdwn'] = request.mrkdwn;
    if (request.unfurlLinks !== undefined) body['unfurl_links'] = request.unfurlLinks;
    if (request.unfurlMedia !== undefined) body['unfurl_media'] = request.unfurlMedia;
    if (request.username !== undefined) body['username'] = request.username;
    if (request.iconEmoji !== undefined) body['icon_emoji'] = request.iconEmoji;
    if (request.iconUrl !== undefined) body['icon_url'] = request.iconUrl;
    if (request.parse !== undefined) body['parse'] = request.parse;

    const response = await send(this.#config, { method: 'POST', path: '/chat.postMessage', body, signal });
    assertSuccess(response, this.#config, 'chat.postMessage');
    const root = readJsonObject(response, this.#config, 'chat.postMessage');
    assertSlackOk(root, this.#config, 'chat.postMessage');
    const channel = optString(root, 'channel');
    const ts = optString(root, 'ts');
    if (channel === undefined || ts === undefined) {
      throw new ConnectorError('malformed', 'slack postMessage: falta channel/ts', { provider: 'slack' });
    }
    const message = asObject(root['message']);
    return { ok: true, channel, ts, text: message === null ? undefined : optString(message, 'text') };
  }

  async history(request: SlackHistoryRequest, signal?: AbortSignal): Promise<SlackHistoryResult> {
    if (request.channel.length === 0) {
      throw new ConnectorError('invalid_request', 'slack history: channel vacío', { provider: 'slack' });
    }
    if (request.limit !== undefined && (request.limit < 1 || request.limit > 999)) {
      throw new ConnectorError('invalid_request', 'slack history: limit debe estar entre 1 y 999', {
        provider: 'slack',
      });
    }
    const query: Record<string, QueryValue> = { channel: request.channel };
    if (request.cursor !== undefined) query['cursor'] = request.cursor;
    if (request.limit !== undefined) query['limit'] = request.limit;
    if (request.oldest !== undefined) query['oldest'] = request.oldest;
    if (request.latest !== undefined) query['latest'] = request.latest;
    if (request.inclusive !== undefined) query['inclusive'] = request.inclusive;
    if (request.includeAllMetadata !== undefined) query['include_all_metadata'] = request.includeAllMetadata;

    const response = await send(this.#config, { method: 'GET', path: '/conversations.history', query, signal });
    assertSuccess(response, this.#config, 'conversations.history');
    const root = readJsonObject(response, this.#config, 'conversations.history');
    assertSlackOk(root, this.#config, 'conversations.history');
    const rawMessages = root['messages'];
    if (!Array.isArray(rawMessages)) {
      throw new ConnectorError('malformed', 'slack history: falta la lista messages', { provider: 'slack' });
    }
    const metadata = asObject(root['response_metadata']);
    const hasMore = optBoolean(root, 'has_more') ?? false;
    const nextCursor = metadata === null ? undefined : optString(metadata, 'next_cursor');
    if (hasMore && nextCursor === undefined) {
      throw new ConnectorError('malformed', 'slack history: has_more sin next_cursor', { provider: 'slack' });
    }
    return {
      ok: true,
      messages: rawMessages.map((raw) => mapMessage(raw, this.#config)),
      hasMore,
      nextCursor,
      pinCount: optNumber(root, 'pin_count'),
    };
  }
}
