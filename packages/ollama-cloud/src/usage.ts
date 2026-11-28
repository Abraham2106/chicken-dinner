// Uso normalizado de las respuestas nativas y de /v1/chat/completions.
// Docs: https://docs.ollama.com/api/usage.md
//   total_duration, load_duration, prompt_eval_duration y eval_duration están
//   en nanosegundos; prompt_eval_cached_count informa tokens leídos de caché.
// Docs: https://docs.ollama.com/api/openai-compatibility (stream_options.include_usage)
// Docs caché KV: https://ollama.com/blog/open-models-long-horizon-agents

import { isRecord, OllamaError, type JsonRecord } from './errors.ts';
import type { Usage } from './types.ts';

function countOf(raw: JsonRecord, key: string): number {
  const value = raw[key];
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new OllamaError('protocol', `métrica ${key} no es un número válido`);
  }
  return value;
}

function nanosOf(raw: JsonRecord, key: string): number {
  return countOf(raw, key);
}

export const EMPTY_USAGE: Usage = {
  promptEvalCount: 0,
  promptEvalCachedCount: 0,
  evalCount: 0,
  totalDurationNs: 0,
  loadDurationNs: 0,
  promptEvalDurationNs: 0,
  evalDurationNs: 0,
  reported: false,
};

// Normaliza los campos documentados en /api/chat y /api/generate. Si la API
// no informa métricas, reported=false; si informa cero tokens, reported=true.
export function normalizeNativeUsage(raw: JsonRecord): Usage {
  const reported = raw['prompt_eval_count'] !== undefined || raw['eval_count'] !== undefined ||
    raw['total_duration'] !== undefined || raw['prompt_eval_cached_count'] !== undefined;
  if (!reported) return EMPTY_USAGE;
  return {
    promptEvalCount: countOf(raw, 'prompt_eval_count'),
    promptEvalCachedCount: countOf(raw, 'prompt_eval_cached_count'),
    evalCount: countOf(raw, 'eval_count'),
    totalDurationNs: nanosOf(raw, 'total_duration'),
    loadDurationNs: nanosOf(raw, 'load_duration'),
    promptEvalDurationNs: nanosOf(raw, 'prompt_eval_duration'),
    evalDurationNs: nanosOf(raw, 'eval_duration'),
    reported: true,
  };
}

// La compatibilidad OpenAI expone prompt_tokens/completion_tokens y, cuando
// está disponible, prompt_tokens_details.cached_tokens. No hay duraciones en
// ese esquema: se dejan a cero y se documenta como supuesto no verificado.
export function normalizeOpenAiUsage(raw: unknown): Usage {
  if (raw === undefined || raw === null) return EMPTY_USAGE;
  if (!isRecord(raw)) throw new OllamaError('protocol', 'usage de OpenAI no es un objeto');
  const prompt = countOf(raw, 'prompt_tokens');
  const completion = countOf(raw, 'completion_tokens');
  const reported = raw['prompt_tokens'] !== undefined || raw['completion_tokens'] !== undefined;
  if (!reported) return EMPTY_USAGE;
  let cached = 0;
  const details = raw['prompt_tokens_details'];
  if (isRecord(details) && details['cached_tokens'] !== undefined) {
    cached = countOf(details, 'cached_tokens');
  }
  return {
    promptEvalCount: prompt,
    promptEvalCachedCount: cached,
    evalCount: completion,
    totalDurationNs: 0,
    loadDurationNs: 0,
    promptEvalDurationNs: 0,
    evalDurationNs: 0,
    reported: true,
  };
}

export function cacheHitRatio(usage: Usage): number {
  if (usage.promptEvalCount === 0) return 0;
  return usage.promptEvalCachedCount / usage.promptEvalCount;
}

export function generatedTokensPerSecond(usage: Usage): number {
  if (usage.evalDurationNs <= 0) return 0;
  return usage.evalCount / (usage.evalDurationNs / 1_000_000_000);
}

export function durationMs(nanoseconds: number): number {
  return nanoseconds / 1_000_000;
}
