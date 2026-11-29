// Servidor Apify falso sobre node:http. Reproduce las rutas documentadas que
// usa el cliente, sin red real. Valida autenticación: en modo token exige Bearer;
// en modo gateway exige que NO llegue Authorization (el token vive en Sprites).
// Referencias: https://docs.apify.com/api/v2

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { ActorStatus, StoreActor } from '../../src/types.ts';

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  readonly authorization: string | undefined;
  readonly body: string | undefined;
}

interface StoredRun {
  id: string;
  actId: string;
  status: ActorStatus;
  statusMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  defaultDatasetId: string;
  input: unknown;
  maxTotalChargeUsd: number | null;
  polls: number;
}

export interface FakeApifyOptions {
  // Si se pasa, cada petición debe traer exactamente "Bearer <token>".
  readonly bearerToken?: string;
  // Prefijo del gateway, p. ej. /v1/gateway/apify/conn-123.
  readonly basePath?: string;
  readonly pollsToSucceed?: number;
  readonly neverFinish?: boolean;
  readonly store?: readonly StoreActor[];
  readonly datasets?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}

export interface FakeApifyServer {
  readonly base: string;
  readonly requests: FakeRequest[];
  readonly runs: Map<string, StoredRun>;
  failNext(match: string, status: number): void;
  rawNext(match: string, status: number, body: string): void;
  setRunStatus(runId: string, status: ActorStatus): void;
  close(): Promise<void>;
}

const NOW = '2026-11-27T12:00:00.000Z';

function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...extra });
  res.end(JSON.stringify(body));
}

function errorBody(status: number): string {
  const type = status === 429 ? 'rate-limit-exceeded' : status === 401 ? 'invalid-token' : 'internal-error';
  return JSON.stringify({ error: { type, message: 'fallo inyectado por el servidor falso' } });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function defaultStore(): StoreActor[] {
  return [
    {
      id: 'actor-1', name: 'website-content-crawler', username: 'apify', title: 'Website Content Crawler',
      description: 'Crawlea sitios y extrae texto', url: 'https://apify.com/apify/website-content-crawler',
      categories: ['web-scraping'], badge: null, isVerified: true, pricingModel: 'PAY_PER_EVENT',
      stats: {
        totalUsers: 1000, totalRuns: 5000, totalUsers7Days: 100, totalUsers30Days: 300,
        totalUsers90Days: 600, actorReviewRating: 4.8, actorReviewCount: 120,
      },
    },
    {
      id: 'actor-2', name: 'poco-usado', username: 'otro', title: 'Poco usado',
      description: 'Actor con pocas señales', url: null, categories: ['other'], badge: null,
      isVerified: false, pricingModel: 'FREE',
      stats: {
        totalUsers: 10, totalRuns: 20, totalUsers7Days: 1, totalUsers30Days: 2,
        totalUsers90Days: 4, actorReviewRating: 3.1, actorReviewCount: 3,
      },
    },
  ];
}

export async function startFakeApify(options: FakeApifyOptions = {}): Promise<FakeApifyServer> {
  const basePath = options.basePath ?? '';
  const pollsToSucceed = options.pollsToSucceed ?? 2;
  const requests: FakeRequest[] = [];
  const runs = new Map<string, StoredRun>();
  const store = options.store ?? defaultStore();
  const datasets = new Map<string, Record<string, unknown>[]>();
  datasets.set('ds-contract', [1, 2, 3, 4, 5].map((n) => ({ n })));
  for (const [id, items] of Object.entries(options.datasets ?? {})) {
    datasets.set(id, items.map((item) => ({ ...item })));
  }
  const injections: Array<{ match: string; status: number; body: string }> = [];
  let counter = 0;

  function runObject(run: StoredRun): Record<string, unknown> {
    const succeeded = run.status === 'SUCCEEDED';
    return {
      id: run.id,
      actId: run.actId,
      status: run.status,
      statusMessage: run.statusMessage,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      defaultDatasetId: run.defaultDatasetId,
      buildId: 'build-1',
      consoleUrl: `https://console.apify.com/actors/${run.actId}/runs/${run.id}`,
      usage: succeeded ? { ACTOR_COMPUTE_UNITS: 1, DATASET_WRITES: 5 } : null,
      usageUsd: succeeded ? { ACTOR_COMPUTE_UNITS: 0.42 } : null,
      usageTotalUsd: succeeded ? 0.42 : null,
      stats: { computeUnits: succeeded ? 1 : null },
      options: { maxTotalChargeUsd: run.maxTotalChargeUsd },
      chargedEventCounts: succeeded ? { 'result-item': 5 } : null,
    };
  }

  function storeActorObject(actor: StoreActor): Record<string, unknown> {
    return {
      id: actor.id,
      name: actor.name,
      username: actor.username,
      title: actor.title,
      description: actor.description,
      url: actor.url,
      categories: actor.categories,
      badge: actor.badge,
      isVerified: actor.isVerified,
      stats: actor.stats,
      currentPricingInfo: { pricingModel: actor.pricingModel },
    };
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    const authorization = req.headers['authorization'];
    const bodyText = method === 'POST' ? await readBody(req) : '';
    requests.push({ method, path: url.pathname, search: url.search, authorization, body: bodyText || undefined });

    const injectionIndex = injections.findIndex((entry) => `${url.pathname}${url.search}`.includes(entry.match));
    if (injectionIndex !== -1) {
      const [injection] = injections.splice(injectionIndex, 1);
      json(res, injection!.status, injection!.body.startsWith('{') ? JSON.parse(injection!.body) as unknown : injection!.body);
      return;
    }

    if (options.bearerToken !== undefined && authorization !== `Bearer ${options.bearerToken}`) {
      return json(res, 401, errorBody(401));
    }
    if (options.bearerToken === undefined && authorization !== undefined) {
      return json(res, 401, { error: { type: 'unexpected_authorization', message: 'el gateway no recibe Authorization' } });
    }

    let path = url.pathname;
    if (basePath !== '' && path.startsWith(basePath)) path = path.slice(basePath.length);

    const start = /^\/v2\/actors\/([^/]+)\/runs$/.exec(path);
    if (method === 'POST' && start) {
      // Como el gateway real: el Actor va como "usuario~actor"; un "/" codificado da 403.
      if (/%2F/i.test(start[1]!)) return json(res, 403, errorBody(403));
      let input: unknown = {};
      try {
        input = bodyText === '' ? {} : JSON.parse(bodyText) as unknown;
      } catch {
        return json(res, 400, errorBody(400));
      }
      const capText = url.searchParams.get('maxTotalChargeUsd');
      const capValue = capText === null ? null : Number(capText);
      counter += 1;
      const run: StoredRun = {
        id: `run-${counter}`,
        actId: decodeURIComponent(start[1]!).replace('~', '/'),
        status: 'RUNNING',
        statusMessage: null,
        startedAt: NOW,
        finishedAt: null,
        defaultDatasetId: 'ds-contract',
        input,
        maxTotalChargeUsd: capValue !== null && Number.isFinite(capValue) ? capValue : null,
        polls: 0,
      };
      runs.set(run.id, run);
      return json(res, 201, { data: runObject(run) }, { location: `https://api.apify.com/v2/actor-runs/${run.id}` });
    }

    const runGet = /^\/v2\/actor-runs\/([^/]+)$/.exec(path);
    if (method === 'GET' && runGet) {
      const run = runs.get(decodeURIComponent(runGet[1]!));
      if (run === undefined) return json(res, 404, errorBody(404));
      if (!['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(run.status)) {
        run.polls += 1;
        if (!options.neverFinish && run.polls >= pollsToSucceed) {
          run.status = 'SUCCEEDED';
          run.finishedAt = NOW;
        }
      }
      return json(res, 200, { data: runObject(run) });
    }

    const abort = /^\/v2\/actor-runs\/([^/]+)\/abort$/.exec(path);
    if (method === 'POST' && abort) {
      const run = runs.get(decodeURIComponent(abort[1]!));
      if (run === undefined) return json(res, 404, errorBody(404));
      if (!['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(run.status)) {
        run.status = 'ABORTED';
        run.statusMessage = 'Actor was aborted';
        run.finishedAt = NOW;
      }
      return json(res, 200, { data: runObject(run) });
    }

    const datasetItems = /^\/v2\/datasets\/([^/]+)\/items$/.exec(path);
    if (method === 'GET' && datasetItems) {
      const id = decodeURIComponent(datasetItems[1]!);
      const items = datasets.get(id);
      if (items === undefined) return json(res, 404, errorBody(404));
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const limit = Number(url.searchParams.get('limit') ?? String(items.length));
      const fields = url.searchParams.get('fields')?.split(',');
      const omit = url.searchParams.get('omit')?.split(',');
      let selected = items.map((item) => {
        const out: Record<string, unknown> = {};
        if (fields === undefined) Object.assign(out, item);
        else for (const key of fields) if (key in item) out[key] = item[key];
        for (const key of omit ?? []) delete out[key];
        return out;
      });
      const clean = url.searchParams.get('clean');
      if (clean === '1' || clean === 'true') selected = selected.filter((item) => Object.keys(item).length > 0);
      if (url.searchParams.get('desc') === '1' || url.searchParams.get('desc') === 'true') selected = selected.reverse();
      const page = selected.slice(offset, offset + limit);
      return json(res, 200, page, {
        'x-apify-pagination-offset': String(offset),
        'x-apify-pagination-limit': String(limit),
        'x-apify-pagination-count': String(page.length),
        'x-apify-pagination-total': String(selected.length),
        'x-apify-pagination-desc': 'false',
      });
    }

    const datasetGet = /^\/v2\/datasets\/([^/]+)$/.exec(path);
    if (method === 'GET' && datasetGet) {
      const id = decodeURIComponent(datasetGet[1]!);
      const items = datasets.get(id);
      if (items === undefined) return json(res, 404, errorBody(404));
      return json(res, 200, {
        data: {
          id, name: null, title: null, itemCount: items.length, cleanItemCount: items.length,
          createdAt: NOW, modifiedAt: NOW, actRunId: null,
        },
      });
    }

    if (method === 'GET' && path === '/v2/store') {
      const term = url.searchParams.get('search')?.toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? '100');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const matches = store.filter((actor) => {
        if (term !== undefined) {
          const haystack = `${actor.name} ${actor.title} ${actor.username} ${actor.description ?? ''}`.toLowerCase();
          if (!haystack.includes(term)) return false;
        }
        const category = url.searchParams.get('category');
        if (category !== null && !actor.categories.includes(category)) return false;
        const username = url.searchParams.get('username');
        if (username !== null && actor.username !== username) return false;
        const pricing = url.searchParams.get('pricingModel');
        return pricing === null || actor.pricingModel === pricing;
      });
      const items = matches.slice(offset, offset + limit).map(storeActorObject);
      return json(res, 200, {
        data: { items, total: matches.length, count: items.length, offset, limit, desc: false },
      });
    }

    return json(res, 404, errorBody(404));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor sin puerto');
  return {
    base: `http://127.0.0.1:${address.port}${basePath}`,
    requests,
    runs,
    failNext(match: string, status: number): void {
      injections.push({ match, status, body: errorBody(status) });
    },
    rawNext(match: string, status: number, body: string): void {
      injections.push({ match, status, body });
    },
    setRunStatus(runId: string, status: ActorStatus): void {
      const run = runs.get(runId);
      if (run === undefined) throw new Error(`run inexistente: ${runId}`);
      run.status = status;
    },
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
