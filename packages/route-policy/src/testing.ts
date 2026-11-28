// Fakes exportados como "@chicken-dinner/route-policy/testing": store en
// memoria, API montada sobre ese store, store que falla a propósito y servidor
// node:http en puerto efímero. Nada de red externa ni credenciales.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDecisionApi } from './api.ts';
import { compilePolicy } from './engine.ts';
import type {
  CompiledRoutePolicy,
  RouteDecisionApi,
  RoutePolicyDocument,
  RoutePolicyStore,
} from './types.ts';

export function createMemoryRoutePolicyStore(
  initial: readonly CompiledRoutePolicy[] = [],
): RoutePolicyStore & { readonly size: number } {
  const policies = new Map<string, CompiledRoutePolicy>(initial.map((policy) => [policy.connector, policy]));
  return {
    get size() {
      return policies.size;
    },
    async put(policy: CompiledRoutePolicy): Promise<CompiledRoutePolicy> {
      policies.set(policy.connector, policy);
      return policy;
    },
    async get(connector: string): Promise<CompiledRoutePolicy | undefined> {
      return policies.get(connector);
    },
    async remove(connector: string): Promise<boolean> {
      return policies.delete(connector);
    },
    async list(): Promise<readonly CompiledRoutePolicy[]> {
      return [...policies.values()];
    },
  };
}

export function createFakeDecisionApi(initial: readonly RoutePolicyDocument[] = []): RouteDecisionApi {
  const store = createMemoryRoutePolicyStore(initial.map((document) => compilePolicy(document)));
  return createDecisionApi(store);
}

// Para probar la ruta de error: decide() debe fallar con un error tipado,
// no devolver una decisión "deny".
export function throwingRoutePolicyStore(error: unknown): RoutePolicyStore {
  const raise = (): never => {
    throw error;
  };
  return {
    async put() {
      return raise();
    },
    async get() {
      return raise();
    },
    async remove() {
      return raise();
    },
    async list() {
      return raise();
    },
  };
}

export interface FakeServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export async function startFakeServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
): Promise<FakeServer> {
  const server: Server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch(() => {
      if (!res.writableEnded) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        res.end();
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
