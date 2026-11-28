// Adapter HTTP del juez, sobre `fetch` (Node ≥ 24) y sin dependencias.
// Fuentes oficiales consultadas:
// - https://nodejs.org/api/globals.html#fetch
// - https://nodejs.org/api/http.html
// - https://developer.mozilla.org/en-US/docs/Web/HTTP/Methods/POST
// Igual que el gateway de Sprites, NO se envía cabecera `Authorization`: las
// credenciales viven cifradas en la organización y nunca pasan por este código.
// Ningún error se convierte en un dictamen "fail" ni en una lista vacía.

import { EvalsError } from './errors.ts';
import { validateJudgeResult } from './judge.ts';
import type { JudgeInput, JudgePort, JudgeResult } from './types.ts';

export interface HttpJudgeOptions {
  readonly endpoint: string | URL;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

function parseEndpoint(endpoint: string | URL): URL {
  let url: URL;
  try {
    url = endpoint instanceof URL ? new URL(endpoint.href) : new URL(endpoint);
  } catch (cause) {
    throw new EvalsError('invalid_option', 'endpoint del juez no es una URL válida', { cause });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new EvalsError('invalid_option', 'el endpoint del juez debe ser http o https');
  }
  if (url.username !== '' || url.password !== '') {
    throw new EvalsError('invalid_option', 'el endpoint del juez no debe incluir credenciales');
  }
  return url;
}

/** Cuerpo enviado al juez: nunca incluye `expected`, `negative` ni `tags`. */
export function judgeRequestBody(input: JudgeInput): string {
  return JSON.stringify({
    caseId: input.caseId,
    prompt: input.prompt,
    output: input.output,
    rubric: input.rubric,
    rubricDigest: input.rubricDigest,
  });
}

export class HttpJudgeClient implements JudgePort {
  readonly endpoint: URL;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: HttpJudgeOptions) {
    this.endpoint = parseEndpoint(options.endpoint);
    this.fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? 5000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new EvalsError('invalid_option', 'timeoutMs debe ser un número positivo');
    }
    this.timeoutMs = timeoutMs;
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: judgeRequestBody(input),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      throw new EvalsError('transport', 'fallo de transporte al juez HTTP', { cause });
    }
    if (!response.ok) {
      throw new EvalsError('judge_failed', `el juez HTTP respondió ${response.status}`, {
        status: response.status,
      });
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (cause) {
      throw new EvalsError('invalid_judge_result', 'el juez HTTP devolvió JSON inválido', { cause });
    }
    return validateJudgeResult(payload, input.rubric);
  }
}
