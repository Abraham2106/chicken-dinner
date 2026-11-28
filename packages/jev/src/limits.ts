// Validación de límites ANTES de enviar. Jev 1.14: 64k tokens por request y
// 32k tokens por pregunta (estado + esa pregunta). El conteo real depende del
// tokenizador del proveedor; aquí se usa una estimación conservadora de UTF-8/4
// que se puede sustituir por un contador propio mediante `estimateTokens`.
// Docs: https://docs.typesafe.ai/models.md#context-length
//       https://docs.typesafe.ai/api/errors.md (solo números finitos, ≤64 niveles)

import { JevError } from './errors.ts';
import type { SystemOneRequest } from './types.ts';

export const LIMITS = {
  maxRequestTokens: 64_000,
  maxQuestionTokens: 32_000,
  utf8BytesPerToken: 4,
  maxNesting: 64,
} as const;

// Con TypeSafe-Danger-Zone-Long-Context: true ambos límites suben a 262k.
// Docs: https://docs.typesafe.ai/models.md#long-context
export const LONG_CONTEXT_LIMITS = {
  maxRequestTokens: 262_000,
  maxQuestionTokens: 262_000,
  utf8BytesPerToken: LIMITS.utf8BytesPerToken,
  maxNesting: LIMITS.maxNesting,
} as const;

export interface TokenLimits {
  readonly maxRequestTokens: number;
  readonly maxQuestionTokens: number;
}

export type TokenEstimator = (value: unknown) => number;

const encoder = new TextEncoder();

// Rechaza NaN/Infinity, undefined y profundidad excesiva: JSON.stringify los
// silenciaría (NaN -> null) y el proveedor los rechazaría con 400.
export function assertFiniteJson(value: unknown, path = 'value', depth = 0): void {
  if (depth > LIMITS.maxNesting) {
    throw new JevError('invalid_request', `${path} supera ${LIMITS.maxNesting} niveles de anidamiento`);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new JevError('invalid_request', `${path} contiene un número no finito`);
    return;
  }
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw new JevError('invalid_request', `${path} contiene un valor no serializable`);
  }
  if (value === undefined) throw new JevError('invalid_request', `${path} contiene undefined`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertFiniteJson(value[i], `${path}[${i}]`, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) assertFiniteJson(child, `${path}.${key}`, depth + 1);
    return;
  }
  throw new JevError('invalid_request', `${path} contiene un valor no serializable`);
}

export function estimateTokens(value: unknown): number {
  assertFiniteJson(value);
  const json = JSON.stringify(value);
  if (json === undefined) throw new JevError('invalid_request', 'valor no serializable');
  return Math.ceil(encoder.encode(json).byteLength / LIMITS.utf8BytesPerToken);
}

export interface SizeReport {
  readonly requestTokens: number;
  readonly questionTokens: Readonly<Record<string, number>>;
}

export function validateRequestSize(
  request: SystemOneRequest,
  estimator: TokenEstimator = estimateTokens,
  limits: TokenLimits = LIMITS,
): SizeReport {
  assertFiniteJson(request);
  const requestTokens = estimator(request);
  if (!Number.isFinite(requestTokens) || requestTokens < 0) {
    throw new JevError('invalid_request', 'estimateTokens devolvió un valor inválido');
  }
  const questionTokens: Record<string, number> = {};
  for (const name of Object.keys(request.questions)) {
    const tokens = estimator({ state: request.state, questions: { [name]: request.questions[name] } });
    if (!Number.isFinite(tokens) || tokens < 0) {
      throw new JevError('invalid_request', `estimateTokens devolvió un valor inválido para ${name}`);
    }
    questionTokens[name] = tokens;
  }
  if (requestTokens > limits.maxRequestTokens) {
    throw new JevError('limit_exceeded', `request de ${requestTokens} tokens supera ${limits.maxRequestTokens}`);
  }
  for (const [name, tokens] of Object.entries(questionTokens)) {
    if (tokens > limits.maxQuestionTokens) {
      throw new JevError('limit_exceeded', `pregunta ${name} de ${tokens} tokens supera ${limits.maxQuestionTokens}`);
    }
  }
  return { requestTokens, questionTokens };
}
