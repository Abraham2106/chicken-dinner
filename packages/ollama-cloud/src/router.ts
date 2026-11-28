// Router de "un modelo por tarea" con decisión y razón explícitas registradas.
// Docs: https://ollama.com/blog/fly-io-sprites (fuzzing con varios modelos:
// cambiar el campo model según la tarea)
// Docs: https://ollama.com/blog/open-models-long-horizon-agents (cada tarea
// decide su prefijo y su modelo sin reescribir la cabecera de la sesión)
// Docs API: https://docs.ollama.com/api/chat

import { OllamaError } from './errors.ts';
import type { ChatMessage, ChatRequest, ChatResult, ModelOptions } from './types.ts';

export interface TaskRoute {
  readonly task: string;
  readonly model: string;
  readonly reason: string;
  readonly options?: ModelOptions;
}

export interface RouteDecision {
  readonly id: string;
  readonly task: string;
  readonly model: string;
  readonly reason: string;
  readonly options: ModelOptions | undefined;
  readonly decidedAt: string;
}

export interface RoutedChatResult {
  readonly decision: RouteDecision;
  readonly result: ChatResult;
}

export interface ChatExecutor {
  chat(request: ChatRequest): Promise<ChatResult>;
}

export interface TaskRouter {
  readonly name: string;
  route(task: string): RouteDecision;
  run(task: string, messages: readonly ChatMessage[], options?: ModelOptions): Promise<RoutedChatResult>;
  history(): readonly RouteDecision[];
}

export interface TaskRouterOptions {
  readonly name?: string;
  readonly routes: readonly TaskRoute[];
  readonly fallback?: TaskRoute;
  readonly executor: ChatExecutor;
  readonly now?: () => Date;
}

function assertRoute(route: TaskRoute, label: string): void {
  if (route.task.length === 0 || route.model.length === 0 || route.reason.length === 0) {
    throw new OllamaError('invalid_request', `${label}: task, model y reason son obligatorios`);
  }
}

export function createTaskRouter(options: TaskRouterOptions): TaskRouter {
  const name = options.name ?? 'router';
  const routes = new Map<string, TaskRoute>();
  for (const route of options.routes) {
    assertRoute(route, 'ruta');
    if (routes.has(route.task)) {
      throw new OllamaError('invalid_request', `tarea duplicada: ${route.task}`);
    }
    routes.set(route.task, route);
  }
  if (options.fallback !== undefined) assertRoute(options.fallback, 'fallback');
  const decisions: RouteDecision[] = [];
  const now = options.now ?? (() => new Date());

  function route(task: string): RouteDecision {
    const chosen = routes.get(task) ?? options.fallback;
    // Sin ruta y sin fallback es un error: nunca se elige un modelo al azar.
    if (chosen === undefined) {
      throw new OllamaError('no_route', `sin modelo para la tarea ${task} y sin fallback`);
    }
    const decidedAt = now().toISOString();
    const decision: RouteDecision = {
      id: `${name}-${decisions.length + 1}`,
      task,
      model: chosen.model,
      reason: chosen.reason,
      options: chosen.options,
      decidedAt,
    };
    decisions.push(decision);
    return decision;
  }

  return {
    name,
    route,
    history: () => [...decisions],
    async run(task, messages, callerOptions) {
      const decision = route(task);
      const request: ChatRequest = {
        model: decision.model,
        messages,
        ...(decision.options === undefined && callerOptions === undefined
          ? {}
          : { options: { ...decision.options, ...callerOptions } }),
      };
      const result = await options.executor.chat(request);
      return { decision, result };
    },
  };
}
