// API de decisión sobre el puerto RoutePolicyStore. Compila, guarda y decide.
// Los errores del store se envuelven como RoutePolicyError('decision_failed')
// conservando la causa: nunca se convierten en una respuesta "deny" ni en una
// lista vacía. La capa HTTP decide el status (500, no 403).

import { RoutePolicyError, isRoutePolicyError } from './errors.ts';
import { compilePolicy, decide, parseRequest } from './engine.ts';
import type {
  CompiledRoutePolicy,
  RouteDecisionApi,
  RoutePolicyDocument,
  RoutePolicyStore,
} from './types.ts';

function wrap(label: string, error: unknown): never {
  if (isRoutePolicyError(error)) throw error;
  throw new RoutePolicyError('decision_failed', label, 'No se pudo completar la operación de política de rutas', {
    cause: error,
  });
}

export function createDecisionApi(store: RoutePolicyStore): RouteDecisionApi {
  return {
    async decide(input: unknown) {
      const request = parseRequest(input);
      let policy: CompiledRoutePolicy | undefined = undefined;
      try {
        policy = await store.get(request.connector);
      } catch (error) {
        wrap(`store.get(${request.connector})`, error);
      }
      return decide(policy, request);
    },

    async setPolicy(document: RoutePolicyDocument): Promise<CompiledRoutePolicy> {
      const compiled = compilePolicy(document);
      try {
        return await store.put(compiled);
      } catch (error) {
        wrap('store.put', error);
      }
    },

    async putPolicy(policy: CompiledRoutePolicy): Promise<CompiledRoutePolicy> {
      try {
        return await store.put(policy);
      } catch (error) {
        wrap('store.put', error);
      }
    },

    async getPolicy(connector: string): Promise<CompiledRoutePolicy | undefined> {
      try {
        return await store.get(connector);
      } catch (error) {
        wrap(`store.get(${connector})`, error);
      }
    },

    async removePolicy(connector: string): Promise<boolean> {
      try {
        return await store.remove(connector);
      } catch (error) {
        wrap(`store.remove(${connector})`, error);
      }
    },

    async listPolicies(): Promise<readonly CompiledRoutePolicy[]> {
      try {
        return await store.list();
      } catch (error) {
        wrap('store.list', error);
      }
    },
  };
}
