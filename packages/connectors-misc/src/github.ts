// Cliente fino para GitHub Issues REST API (crear, comentar, listar).
// Documentación oficial: https://docs.github.com/en/rest/issues/issues
// Versiones/headers: Accept application/vnd.github+json y
// X-GitHub-Api-Version. Las respuestas de "list issues" también incluyen PRs;
// el campo `pullRequest` permite distinguirlos sin perder información.

import { ConnectorError } from './errors.ts';
import {
  assertSuccess,
  fetchTransport,
  readJsonArray,
  readJsonObject,
  segment,
  send,
  withAuthDefaults,
  type ClientConfig,
  type ClientOptions,
  type QueryValue,
} from './transport.ts';
import { asObject, optNumber, optString, optStringArray } from './values.ts';

export type GitHubIssueState = 'open' | 'closed' | 'all';
export type GitHubIssueSort = 'created' | 'updated' | 'comments';
export type GitHubSortDirection = 'asc' | 'desc';

export interface GitHubCreateIssueRequest {
  readonly owner: string;
  readonly repo: string;
  readonly title: string;
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly assignees?: readonly string[];
  readonly milestone?: number | string;
}

export interface GitHubCommentRequest {
  readonly owner: string;
  readonly repo: string;
  readonly issueNumber: number;
  readonly body: string;
}

export interface GitHubListIssuesRequest {
  readonly owner: string;
  readonly repo: string;
  readonly state?: GitHubIssueState;
  readonly labels?: readonly string[];
  readonly sort?: GitHubIssueSort;
  readonly direction?: GitHubSortDirection;
  readonly since?: string;
  readonly perPage?: number;
  readonly page?: number;
}

export interface GitHubIssue {
  readonly id: number;
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly htmlUrl: string;
  readonly body?: string;
  readonly labels: readonly string[];
  readonly comments: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly pullRequest: boolean;
}

export interface GitHubIssueComment {
  readonly id: number;
  readonly body?: string;
  readonly htmlUrl: string;
  readonly createdAt?: string;
}

export type GitHubClientOptions = ClientOptions;

function configOf(options: GitHubClientOptions): ClientConfig {
  return {
    provider: 'github',
    baseUrl: options.baseUrl ?? 'https://api.github.com',
    auth: withAuthDefaults(options.auth, { header: 'authorization', scheme: 'bearer' }),
    transport: options.transport ?? fetchTransport(),
    defaultHeaders: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2026-03-10',
    },
  };
}

function repoPath(config: ClientConfig, owner: string, repo: string): string {
  return `/repos/${segment(owner, config)}/${segment(repo, config)}`;
}

function mapIssue(raw: unknown, config: ClientConfig): GitHubIssue {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'github: issue inesperado', { provider: config.provider });
  }
  const id = optNumber(object, 'id');
  const number = optNumber(object, 'number');
  const title = optString(object, 'title');
  const state = optString(object, 'state');
  const htmlUrl = optString(object, 'html_url') ?? optString(object, 'htmlUrl');
  const comments = optNumber(object, 'comments');
  if (id === undefined || number === undefined || title === undefined || state === undefined
      || htmlUrl === undefined || comments === undefined) {
    throw new ConnectorError('malformed', 'github: issue incompleto', { provider: config.provider });
  }
  const labels: string[] = [];
  if (Array.isArray(object['labels'])) {
    for (const rawLabel of object['labels']) {
      if (typeof rawLabel === 'string') {
        labels.push(rawLabel);
      } else {
        const label = asObject(rawLabel);
        const name = label === null ? undefined : optString(label, 'name');
        if (name !== undefined) labels.push(name);
      }
    }
  }
  return {
    id,
    number,
    title,
    state,
    htmlUrl,
    body: optString(object, 'body'),
    labels,
    comments,
    createdAt: optString(object, 'created_at') ?? optString(object, 'createdAt'),
    updatedAt: optString(object, 'updated_at') ?? optString(object, 'updatedAt'),
    pullRequest: object['pull_request'] !== undefined,
  };
}

function mapComment(raw: unknown, config: ClientConfig): GitHubIssueComment {
  const object = asObject(raw);
  if (object === null) {
    throw new ConnectorError('malformed', 'github: comentario inesperado', { provider: config.provider });
  }
  const id = optNumber(object, 'id');
  const htmlUrl = optString(object, 'html_url') ?? optString(object, 'htmlUrl');
  if (id === undefined || htmlUrl === undefined) {
    throw new ConnectorError('malformed', 'github: comentario incompleto', { provider: config.provider });
  }
  return {
    id,
    htmlUrl,
    body: optString(object, 'body'),
    createdAt: optString(object, 'created_at') ?? optString(object, 'createdAt'),
  };
}

export class GitHubIssuesClient {
  readonly #config: ClientConfig;

  constructor(options: GitHubClientOptions) {
    this.#config = configOf(options);
  }

  async create(request: GitHubCreateIssueRequest, signal?: AbortSignal): Promise<GitHubIssue> {
    if (request.title.length === 0) {
      throw new ConnectorError('invalid_request', 'github createIssue: título vacío', { provider: 'github' });
    }
    const body: Record<string, unknown> = { title: request.title };
    if (request.body !== undefined) body['body'] = request.body;
    if (request.labels !== undefined) body['labels'] = [...request.labels];
    if (request.assignees !== undefined) body['assignees'] = [...request.assignees];
    if (request.milestone !== undefined) body['milestone'] = request.milestone;
    const response = await send(this.#config, {
      method: 'POST',
      path: `${repoPath(this.#config, request.owner, request.repo)}/issues`,
      body,
      signal,
    });
    assertSuccess(response, this.#config, 'github createIssue');
    return mapIssue(readJsonObject(response, this.#config, 'github createIssue'), this.#config);
  }

  async comment(request: GitHubCommentRequest, signal?: AbortSignal): Promise<GitHubIssueComment> {
    if (!Number.isInteger(request.issueNumber) || request.issueNumber < 1) {
      throw new ConnectorError('invalid_request', 'github comment: issueNumber inválido', { provider: 'github' });
    }
    if (request.body.length === 0) {
      throw new ConnectorError('invalid_request', 'github comment: body vacío', { provider: 'github' });
    }
    const response = await send(this.#config, {
      method: 'POST',
      path: `${repoPath(this.#config, request.owner, request.repo)}/issues/${request.issueNumber}/comments`,
      body: { body: request.body },
      signal,
    });
    assertSuccess(response, this.#config, 'github comment');
    return mapComment(readJsonObject(response, this.#config, 'github comment'), this.#config);
  }

  async list(request: GitHubListIssuesRequest, signal?: AbortSignal): Promise<readonly GitHubIssue[]> {
    const query: Record<string, QueryValue> = {};
    if (request.state !== undefined) query['state'] = request.state;
    if (request.labels !== undefined) query['labels'] = request.labels.join(',');
    if (request.sort !== undefined) query['sort'] = request.sort;
    if (request.direction !== undefined) query['direction'] = request.direction;
    if (request.since !== undefined) query['since'] = request.since;
    if (request.perPage !== undefined) {
      if (request.perPage < 1 || request.perPage > 100) {
        throw new ConnectorError('invalid_request', 'github list: perPage debe estar entre 1 y 100', {
          provider: 'github',
        });
      }
      query['per_page'] = request.perPage;
    }
    if (request.page !== undefined) query['page'] = request.page;
    const response = await send(this.#config, {
      method: 'GET',
      path: `${repoPath(this.#config, request.owner, request.repo)}/issues`,
      query,
      signal,
    });
    assertSuccess(response, this.#config, 'github list');
    return readJsonArray(response, this.#config, 'github list').map((raw) => mapIssue(raw, this.#config));
  }
}
