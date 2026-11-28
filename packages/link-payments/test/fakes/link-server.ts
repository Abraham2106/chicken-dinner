// Servidor Link falso sobre node:http, con la ruta exacta del gateway de
// Sprites. Verifica que NO llegue Authorization y que el create pida aprobación.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { APPROVAL_WINDOW_MS, CARD_LIFETIME_MS, MIN_CONTEXT_LENGTH } from '../../src/constants.ts';

interface Stored {
  body: Record<string, unknown>;
  card: Record<string, unknown> | undefined;
}

export interface RecordedRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  body: string;
}

export interface FakeLinkServerOptions {
  connectionId?: string;
  // Reloj inyectable: permite probar el vencimiento sin esperar 30 minutos.
  clock?: () => number;
  // Fuerza un código en la próxima respuesta (para probar el mapeo de errores).
  forceStatus?: number | null;
}

export interface FakeLinkServer {
  base: string;
  basePath: string;
  stored: Map<string, Stored>;
  recorded: RecordedRequest[];
  approve(id: string): void;
  decline(id: string): void;
  setForceStatus(status: number | null): void;
  close(): Promise<void>;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startFakeLinkServer(options: FakeLinkServerOptions = {}): Promise<FakeLinkServer> {
  const connectionId = options.connectionId ?? 'conn_lab';
  const basePath = `/v1/gateway/link/${connectionId}`;
  const stored = new Map<string, Stored>();
  const recorded: RecordedRequest[] = [];
  let counter = 1;
  let forceStatus: number | null = options.forceStatus ?? null;
  const clock = options.clock ?? (() => Date.now());

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    const text = method === 'POST' ? await readBody(req) : '';
    recorded.push({
      method,
      path: `${url.pathname}${url.search}`,
      authorization: typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : undefined,
      body: text,
    });

    if (forceStatus !== null) {
      const status = forceStatus;
      forceStatus = null;
      return json(res, status, { message: 'fallo forzado por el test' });
    }
    if (!url.pathname.startsWith(basePath)) {
      return json(res, 404, { message: 'ruta de gateway inesperada' });
    }
    if (req.headers['authorization'] !== undefined) {
      return json(res, 401, { message: 'el gateway no acepta Authorization' });
    }
    const relative = url.pathname.slice(basePath.length).replace(/^\//, '');
    const parts = relative.split('/');

    if (relative === 'spend_requests' && method === 'GET') {
      return json(res, 200, { data: [...stored.values()].map((entry) => visible(entry, false)) });
    }
    if (relative === 'spend_requests' && method === 'POST') {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return json(res, 400, { message: 'JSON inválido' });
      }
      if (payload['request_approval'] !== true) {
        return json(res, 400, { message: 'request_approval debe ser true' });
      }
      const context = payload['context'];
      if (typeof context !== 'string' || context.trim().length < MIN_CONTEXT_LENGTH) {
        return json(res, 422, { message: 'context demasiado corto' });
      }
      const id = `lsrq_test_${counter++}`;
      const body: Record<string, unknown> = {
        id,
        status: 'pending_approval',
        merchant_name: payload['merchant_name'],
        merchant_url: payload['merchant_url'],
        amount: payload['amount'],
        currency: payload['currency'],
        context,
        test: payload['test'] === true,
        created_at: new Date(clock()).toISOString(),
      };
      stored.set(id, { body, card: undefined });
      return json(res, 201, body);
    }

    if (parts[0] === 'spend_requests' && parts.length >= 2) {
      const id = parts[1] as string;
      const entry = stored.get(id);
      if (entry === undefined) return json(res, 404, { message: 'solicitud inexistente' });
      if (parts.length === 2 && method === 'GET') {
        return json(res, 200, visible(entry, url.searchParams.get('include') === 'card'));
      }
      if (parts.length === 3 && parts[2] === 'cancel' && method === 'POST') {
        if (entry.body['status'] !== 'pending_approval') {
          return json(res, 409, { message: 'solo se puede cancelar si está pendiente' });
        }
        entry.body['status'] = 'canceled';
        return json(res, 200, visible(entry, false));
      }
    }

    return json(res, 404, { message: `ruta desconocida: ${method} ${relative}` });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('servidor sin puerto');

  function visible(entry: Stored, includeCard: boolean): Record<string, unknown> {
    const raw = entry.body['status'];
    const createdAt = Date.parse(String(entry.body['created_at']));
    const status =
      raw === 'pending_approval' && clock() >= createdAt + APPROVAL_WINDOW_MS ? 'expired' : raw;
    const approved = status === 'approved' || status === 'completed';
    if (includeCard && approved && entry.card !== undefined) {
      return { ...entry.body, status, card: entry.card };
    }
    return { ...entry.body, status };
  }

  return {
    base: `http://127.0.0.1:${address.port}${basePath}`,
    basePath,
    stored,
    recorded,
    approve(id: string): void {
      const entry = stored.get(id);
      if (entry === undefined) throw new Error(`solicitud ${id} inexistente`);
      const approvedAt = new Date(clock()).toISOString();
      entry.body['status'] = 'approved';
      entry.body['approved_at'] = approvedAt;
      entry.card = {
        number: '4242424242424242',
        cvc: '123',
        exp_month: 12,
        exp_year: 2030,
        expires_at: new Date(Date.parse(approvedAt) + CARD_LIFETIME_MS).toISOString(),
      };
    },
    decline(id: string): void {
      const entry = stored.get(id);
      if (entry === undefined) throw new Error(`solicitud ${id} inexistente`);
      entry.body['status'] = 'declined';
    },
    setForceStatus(status: number | null): void {
      forceStatus = status;
    },
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
