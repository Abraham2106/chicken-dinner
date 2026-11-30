import { createApifyClient } from '../../apify/src/index.ts';
import { createBoxClient } from '../../box/src/index.ts';
import { createJevClient } from '../../jev/src/index.ts';
import { createClient as createOllamaClient, isOllamaError } from '../../ollama-cloud/src/index.ts';
import { createRecordsClient } from '../../pinecone/src/index.ts';
import { listConnectors } from '../../sprites-gateway/src/index.ts';
import {
  createApifyWorkerAdapter, createBoxJournalAdapter, createJevJudgeAdapter,
  createOllamaReasonerAdapter, createPineconeRecordsContinuityAdapter,
} from '../../standing-ports/src/index.ts';
import type { RealConnectors } from './config.ts';
import type { HostPorts } from './host.ts';

export async function createGatewayPorts(real: RealConnectors, discover = listConnectors): Promise<Partial<Omit<HostPorts, 'invite'>>> {
  const requested = Object.entries(real);
  if (!requested.length) return {};
  const list = await discover();
  for (const [port, { provider, connectionId }] of requested) {
    if (list.connected.some((item) => item.provider === provider && item.connectionId === connectionId)) continue;
    const action = list.needsScopes.find((item) => item.provider === provider)?.requestScopesUrl ??
      list.available.find((item) => item.provider === provider)?.setupUrl;
    throw new Error(`ports.${port}: ${provider} connector unavailable${action ? `. ${safeActionUrl(action)}` : ''}`);
  }
  const auth = ({ connectionId }: { connectionId: string }) => ({ kind: 'gateway' as const, connectionId });
  const { continuity, judge, journal, worker, reasoner } = real;
  const ports: Partial<Omit<HostPorts, 'invite'>> = {};
  // The gateway connector only supports the Records API (2025-04).
  if (continuity) ports.continuity = createPineconeRecordsContinuityAdapter(
    createRecordsClient({ auth: auth(continuity), indexName: continuity.indexName }));
  if (judge) ports.judge = createJevJudgeAdapter(
    createJevClient({ auth: auth(judge), provider: judge.provider, model: judge.model }), judge.model);
  if (journal) ports.journal = createBoxJournalAdapter(createBoxClient({ auth: auth(journal) }), journal.folderId);
  if (reasoner) {
    const ollama = createOllamaReasonerAdapter(createOllamaClient({ auth: auth(reasoner) }), reasoner.model);
    ports.reasoner = {
      async reason(input) {
        try {
          return await ollama.reason(input);
        } catch (error) {
          if (!isOllamaError(error) || error.status !== 402) throw error;
          return { text: 'Service results are ready for review. Standing keeps tool access and spending decisions in its policy.', origin: 'simulated' };
        }
      },
    };
  }
  if (worker) {
    const adapter = createApifyWorkerAdapter(createApifyClient({ auth: auth(worker) }), worker.actors);
    ports.worker = { run: (input) => adapter.run({
      ...input,
      input: { startUrls: [{ url: worker.startUrl }], maxCrawlPages: 1, maxResults: 1, crawlerType: 'cheerio' },
    }) };
  }
  return ports;
}

function safeActionUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.origin + url.pathname;
  } catch {
    // The provider may omit a usable browser URL.
  }
  return 'Check the connector configuration in Fly';
}
