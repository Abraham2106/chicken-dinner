// Adaptador de la Gemini Decisions API al puerto Jev (System One).
// La API no devuelve `model` y su uso viene en `total_input_tokens` /
// `total_output_tokens`; se adapta al contrato estricto de answers.ts.
// Docs:
//  - https://aistudio.google.com/docs/decisions-api
//  - https://blog.google/innovation-and-ai/technology/developers-tools/gemini-decisions-api/
//  - https://api.sprites.dev/v1/gateway (gateway de Sprites: sin credencial en el Sprite)

import { parseSystemOneResponse } from '../answers.ts';
import { JevError } from '../errors.ts';
import { LONG_CONTEXT_LIMITS, validateRequestSize, type TokenEstimator } from '../limits.ts';
import {
  endpointUrl,
  fetchTransport,
  requestJson,
  resolveEndpoint,
  type HttpTransport,
  type JevAuth,
} from '../transport.ts';
import type {
  Content,
  EndpointInfo,
  JevClient,
  JevDiagnostic,
  ModelInfo,
  Question,
  State,
  SystemOneRequest,
  SystemOneResponse,
} from '../types.ts';

export interface GeminiClientOptions {
  readonly provider?: 'gemini';
  readonly auth: JevAuth;
  readonly endpoint?: Partial<EndpointInfo>;
  readonly transport?: HttpTransport;
  readonly estimateTokens?: TokenEstimator;
  readonly onDiagnostic?: (e: JevDiagnostic) => void;
  readonly model?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Gemini autentica con x-goog-api-key en directo; tras el gateway la credencial
// nunca sale de Sprites, así que solo se envía content-type.
function geminiHeaders(auth: JevAuth): Readonly<Record<string, string>> {
  return auth.kind === 'gateway'
    ? { 'content-type': 'application/json' }
    : { 'content-type': 'application/json', 'x-goog-api-key': auth.token };
}

// Los datos estructurados se serializan a texto: las claves del estado deben
// permanecer como datos y no interpretarse como bloques de contenido.
function adaptarInput(state: State): string | readonly { readonly type: 'text'; readonly text: string }[] {
  if (typeof state === 'string') return state;
  const text = JSON.stringify(state);
  if (text === undefined) throw new JevError('invalid_request', 'estado no serializable');
  return [{ type: 'text', text }];
}

function adaptarPregunta(question: Question): Record<string, unknown> {
  if (question.type !== 'noul') {
    return { type: question.type, instructions: question.instructions, criteria: question.criteria };
  }
  const adapted: Record<string, unknown> = { type: question.type, instructions: question.instructions };
  const criteria = question.criteria;
  if (criteria !== undefined) {
    const renombrado: Record<string, Content> = {};
    const verdadero = criteria['true'];
    const falso = criteria['false'];
    if (verdadero !== undefined) renombrado['true_description'] = verdadero;
    if (falso !== undefined) renombrado['false_description'] = falso;
    adapted['criteria'] = renombrado;
  }
  return adapted;
}

function adaptarRespuesta(raw: unknown, model: string): unknown {
  if (!isRecord(raw)) return raw;
  const usage = raw['usage'];
  const adapted: Record<string, unknown> = { ...raw, model };
  adapted['usage'] = isRecord(usage)
    ? { ...usage, input_tokens: usage['total_input_tokens'], output_tokens: usage['total_output_tokens'] }
    : usage;
  return adapted;
}

export function createGeminiDecisionsClient(options: GeminiClientOptions): JevClient {
  const provider = 'gemini';
  const auth = options.auth;
  const endpoint = resolveEndpoint(provider, auth, options.endpoint);
  const transport = options.transport ?? fetchTransport();
  const estimator = options.estimateTokens;
  const diagnostics = options.onDiagnostic;
  const defaultModel = options.model ?? 'gemini-decision-1';

  const send = (body: string): Promise<unknown> => requestJson(endpoint, auth, transport, {
    method: 'POST',
    kind: 'systemOne',
    headers: geminiHeaders(auth),
    body,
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
      // Gemini Decision 1 admite 262,144 tokens de contexto compartido.
      const sized = validateRequestSize(request, estimator, LONG_CONTEXT_LIMITS);
      diagnostics?.({
        kind: 'request',
        provider,
        baseUrl: endpoint.baseUrl,
        path: endpointUrl(endpoint, auth, 'systemOne'),
        model,
        requestTokens: sized.requestTokens,
      });

      const questions: Record<string, Record<string, unknown>> = {};
      for (const [name, question] of Object.entries(request.questions)) {
        questions[name] = adaptarPregunta(question);
      }
      const payload = { model, input: adaptarInput(request.state), questions };
      const raw = await send(JSON.stringify(payload));
      return parseSystemOneResponse(
        adaptarRespuesta(raw, model),
        request,
        (answer) => { diagnostics?.({ kind: 'invalid_answer', provider, answer }); },
        endpoint,
        { modelFallback: model },
      );
    },

    async listModels(): Promise<readonly ModelInfo[]> {
      endpointUrl(endpoint, auth, 'models');
      throw new JevError('unsupported', `${provider} no expone models`);
    },
  };
}
