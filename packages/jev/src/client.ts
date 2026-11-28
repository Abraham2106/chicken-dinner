// Cliente del endpoint System One. Contrato: POST /v1/systemone y GET /v1/models.
// Docs: https://docs.typesafe.ai/api/system-one.md
//       https://docs.typesafe.ai/api/list-models.md
//       https://docs.typesafe.ai/confidence.md
//       https://openrouter.ai/docs/guides/community/typesafe-sdk.md
//       https://docs.ollama.com/api/systemone.md

import { parseSystemOneResponse } from './answers.ts';
import { JevError } from './errors.ts';
import { LIMITS, LONG_CONTEXT_LIMITS, validateRequestSize, type TokenEstimator } from './limits.ts';
import {
  authHeaders,
  endpointUrl,
  requestJson,
  resolveEndpoint,
  fetchTransport,
  type HttpTransport,
  type JevAuth,
  type KnownProvider,
} from './transport.ts';
import type { EndpointInfo, JevClient, JevDiagnostic, ModelInfo, SystemOneRequest, SystemOneResponse } from './types.ts';

export interface JevClientOptions {
  readonly provider?: KnownProvider | string;
  readonly auth: JevAuth;
  readonly endpoint?: Partial<EndpointInfo>;
  readonly transport?: HttpTransport;
  readonly estimateTokens?: TokenEstimator;
  readonly onDiagnostic?: (event: JevDiagnostic) => void;
  readonly model?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createJevClient(options: JevClientOptions): JevClient {
  const provider = options.provider ?? 'typesafe';
  const auth = options.auth;
  const endpoint = resolveEndpoint(provider, auth, options.endpoint);
  const transport = options.transport ?? fetchTransport();
  const estimator = options.estimateTokens;
  const diagnostics = options.onDiagnostic;
  const defaultModel = options.model ?? 'jev-latest';

  const send = (method: 'GET' | 'POST', kind: 'systemOne' | 'models', body?: string, extra?: Record<string, string>): Promise<unknown> =>
    requestJson(endpoint, auth, transport, {
      method,
      kind,
      headers: { ...authHeaders(auth), ...extra },
      ...(body === undefined ? {} : { body }),
    });

  return {
    provider,
    endpoint,

    async systemOne(request: SystemOneRequest): Promise<SystemOneResponse> {
      const model = request.model ?? defaultModel;
      if (typeof model !== 'string' || model.length === 0) throw new JevError('invalid_request', 'model no puede estar vacío');
      if (!isRecord(request.questions) || Object.keys(request.questions).length === 0) {
        throw new JevError('invalid_request', 'questions debe tener al menos una pregunta');
      }
      const sized = validateRequestSize(request, estimator, request.longContext === true ? LONG_CONTEXT_LIMITS : LIMITS);
      diagnostics?.({
        kind: 'request',
        provider,
        baseUrl: endpoint.baseUrl,
        path: endpointUrl(endpoint, auth, 'systemOne'),
        model,
        requestTokens: sized.requestTokens,
      });
      const payload = { model, state: request.state, questions: request.questions };
      const extra = request.longContext === true ? { 'TypeSafe-Danger-Zone-Long-Context': 'true' } : undefined;
      const raw = await send('POST', 'systemOne', JSON.stringify(payload), extra);
      return parseSystemOneResponse(raw, request, (answer) => {
        diagnostics?.({ kind: 'invalid_answer', provider, answer });
      }, endpoint);
    },

    async listModels(): Promise<readonly ModelInfo[]> {
      const raw = await send('GET', 'models');
      if (!isRecord(raw) || !Array.isArray(raw['models'])) {
        throw new JevError('invalid_response', 'models no es una lista');
      }
      const models: ModelInfo[] = [];
      for (const entry of raw['models']) {
        if (!isRecord(entry) || typeof entry['name'] !== 'string' || typeof entry['description'] !== 'string' || typeof entry['release_date'] !== 'string') {
          throw new JevError('invalid_response', 'entrada de models inválida');
        }
        models.push({ name: entry['name'], description: entry['description'], releaseDate: entry['release_date'] });
      }
      return models;
    },
  };
}
