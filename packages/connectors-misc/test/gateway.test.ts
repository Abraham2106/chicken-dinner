// Modo gateway de Sprites para los siete proveedores: la URL lleva el
 // connection_id y nunca se envía Authorization.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AgentMailClient,
  ExaClient,
  FirecrawlClient,
  GitHubIssuesClient,
  ResendClient,
  SlackClient,
  TavilyClient,
} from '../src/index.ts';
import { recordingTransport, type RecordingTransport } from '../src/testing.ts';

const connectionId = 'conn_hacksgiving';
const gateway = 'https://api.sprites.dev/v1/gateway';

function fake(): RecordingTransport {
  return recordingTransport((request) => {
    if (request.url.includes('/exa/')) return { status: 200, body: JSON.stringify({ results: [] }) };
    if (request.url.includes('/tavily/')) {
      return { status: 200, body: JSON.stringify({ query: 'x', results: [] }) };
    }
    if (request.url.includes('/firecrawl/')) {
      return { status: 200, body: JSON.stringify({ success: true, data: { links: [] }, id: 'job', url: 'https://x.test' }) };
    }
    if (request.url.includes('/agentmail/')) {
      return {
        status: 200,
        body: JSON.stringify({
          message_id: 'm1',
          thread_id: 't1',
          count: 0,
          messages: [],
          inbox_id: 'inbox_1',
          timestamp: '2026-11-27T10:00:00Z',
          from: 'a@b.co',
          to: [],
        }),
      };
    }
    if (request.url.includes('/resend/')) return { status: 200, body: JSON.stringify({ id: 'e1' }) };
    if (request.url.includes('/slack/')) {
      return { status: 200, body: JSON.stringify({ ok: true, channel: 'C1', ts: '1' }) };
    }
    if (request.url.includes('/github/')) return { status: 200, body: '[]' };
    return { status: 404, body: '{}' };
  });
}

function assertGatewayRequest(transport: RecordingTransport, expectedUrl: string): void {
  assert.equal(transport.requests.length, 1);
  const request = transport.requests[0];
  assert.ok(request);
  assert.equal(request.url, expectedUrl);
  assert.equal(request.headers['authorization'], undefined);
  assert.equal(request.headers['x-api-key'], undefined);
}

describe('gateway de Sprites sin Authorization', () => {
  it('Exa', async () => {
    const transport = fake();
    const client = new ExaClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.search({ query: 'x' });
    assertGatewayRequest(transport, `${gateway}/exa/${connectionId}/search`);
  });

  it('Tavily', async () => {
    const transport = fake();
    const client = new TavilyClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.search({ query: 'x' });
    assertGatewayRequest(transport, `${gateway}/tavily/${connectionId}/search`);
  });

  it('Firecrawl', async () => {
    const transport = fake();
    const client = new FirecrawlClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.scrape({ url: 'https://x.test' });
    assertGatewayRequest(transport, `${gateway}/firecrawl/${connectionId}/scrape`);
  });

  it('AgentMail', async () => {
    const transport = fake();
    const client = new AgentMailClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.send({ inboxId: 'inbox_1', to: 'a@b.co' });
    assertGatewayRequest(transport, `${gateway}/agentmail/${connectionId}/inboxes/inbox_1/messages/send`);
  });

  it('Resend', async () => {
    const transport = fake();
    const client = new ResendClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.sendEmail({ from: 'a@b.co', to: 'a@b.co', subject: 'x' });
    assertGatewayRequest(transport, `${gateway}/resend/${connectionId}/emails`);
  });

  it('Slack', async () => {
    const transport = fake();
    const client = new SlackClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.postMessage({ channel: 'C1', text: 'hola' });
    assertGatewayRequest(transport, `${gateway}/slack/${connectionId}/chat.postMessage`);
  });

  it('GitHub', async () => {
    const transport = fake();
    const client = new GitHubIssuesClient({ auth: { kind: 'gateway', connectionId }, transport: transport.transport });
    await client.list({ owner: 'org', repo: 'repo' });
    assertGatewayRequest(transport, `${gateway}/github/${connectionId}/repos/org/repo/issues`);
    const request = transport.requests[0];
    assert.ok(request);
    assert.equal(request.headers['x-github-api-version'], '2026-03-10');
  });

  it('la baseUrl directa se ignora en modo gateway', async () => {
    const transport = fake();
    const client = new ExaClient({
      auth: { kind: 'gateway', connectionId },
      baseUrl: 'http://127.0.0.1:1',
      transport: transport.transport,
    });
    await client.search({ query: 'x' });
    assertGatewayRequest(transport, `${gateway}/exa/${connectionId}/search`);
  });
});
