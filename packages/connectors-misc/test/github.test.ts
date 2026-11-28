// Cliente de GitHub Issues contra un servidor HTTP falso (node:http).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { GitHubIssuesClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'github_token_de_prueba_no_real';
const issue = {
  id: 100,
  number: 7,
  title: 'Tarea',
  state: 'open',
  html_url: 'https://github.com/org/repo/issues/7',
  body: 'cuerpo',
  labels: [{ name: 'bug' }, { name: 'hacksgiving' }],
  comments: 2,
  created_at: '2026-11-27T10:00:00Z',
  updated_at: '2026-11-27T11:00:00Z',
};
type Mode = 'ok' | 'unauthorized' | 'malformed';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: GitHubIssuesClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    const path = pathOf(request);
    if (mode === 'unauthorized') {
      sendJson(response, 401, { message: `credencial inválida ${token}` });
      return;
    }
    if (mode === 'malformed') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
      return;
    }
    if (request.method === 'POST' && path === '/repos/org/repo/issues') {
      sendJson(response, 201, issue);
      return;
    }
    if (request.method === 'POST' && path === '/repos/org/repo/issues/7/comments') {
      sendJson(response, 201, {
        id: 200,
        body: 'comentario',
        html_url: 'https://github.com/org/repo/issues/7#issuecomment-200',
        created_at: '2026-11-27T12:00:00Z',
      });
      return;
    }
    if (request.method === 'GET' && path === '/repos/org/repo/issues') {
      sendJson(response, 200, [issue, {
        ...issue,
        number: 8,
        title: 'PR',
        pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/8' },
      }]);
      return;
    }
    sendJson(response, 404, { message: 'ruta no encontrada' });
  });
  client = new GitHubIssuesClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('GitHub Issues contra servidor falso', () => {
  it('create envía título, etiquetas y asignados, y normaliza la issue', async () => {
    mode = 'ok';
    const result = await client.create({
      owner: 'org',
      repo: 'repo',
      title: 'Tarea',
      body: 'cuerpo',
      labels: ['bug'],
      assignees: ['solan'],
      milestone: 1,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/repos/org/repo/issues');
    assert.equal(request.headers['x-github-api-version'], '2026-03-10');
    assert.equal(request.headers['accept'], 'application/vnd.github+json');
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['title'], 'Tarea');
    assert.deepEqual(sent['assignees'], ['solan']);
    assert.equal(sent['milestone'], 1);
    assert.equal(result.number, 7);
    assert.deepEqual(result.labels, ['bug', 'hacksgiving']);
    assert.equal(result.pullRequest, false);
  });

  it('comment publica en el número indicado', async () => {
    mode = 'ok';
    const result = await client.comment({
      owner: 'org',
      repo: 'repo',
      issueNumber: 7,
      body: 'comentario',
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/repos/org/repo/issues/7/comments');
    assert.equal((JSON.parse(request.body) as Record<string, unknown>)['body'], 'comentario');
    assert.equal(result.id, 200);
  });

  it('list filtra por estado y etiquetas y distingue PRs', async () => {
    mode = 'ok';
    const result = await client.list({
      owner: 'org',
      repo: 'repo',
      state: 'open',
      labels: ['bug', 'hacksgiving'],
      sort: 'updated',
      direction: 'desc',
      perPage: 20,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    const url = new URL(request.url, 'http://servidor.falso');
    assert.equal(url.searchParams.get('labels'), 'bug,hacksgiving');
    assert.equal(url.searchParams.get('per_page'), '20');
    assert.equal(result.length, 2);
    assert.equal(result[0]?.pullRequest, false);
    assert.equal(result[1]?.pullRequest, true);
  });

  it('valida owner, repo, número y pagination antes de llamar', async () => {
    const before = server.requests.length;
    await assertTypedFailure(
      () => client.create({ owner: 'org', repo: 'repo', title: '' }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.comment({ owner: 'org', repo: 'repo', issueNumber: 0, body: 'x' }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.list({ owner: 'org', repo: 'repo', perPage: 101 }),
      'invalid_request',
    );
    await assertTypedFailure(
      () => client.list({ owner: 'org/evil', repo: 'repo' }),
      'invalid_request',
    );
    assert.equal(server.requests.length, before);
  });

  it('401 y JSON roto son errores tipados sin credencial', async () => {
    mode = 'unauthorized';
    const error = await assertTypedFailure(
      () => client.list({ owner: 'org', repo: 'repo' }),
      'auth',
    );
    assertNoSecret(error, token);
    mode = 'malformed';
    await assertTypedFailure(() => client.list({ owner: 'org', repo: 'repo' }), 'malformed');
  });
});
