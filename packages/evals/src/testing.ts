// Fakes y adapter HTTP falso sobre node:http. Exportado como
// "@chicken-dinner/evals/testing". Son fakes fieles: pasan la misma suite de
// contrato que el cliente HTTP real y devuelven resultados con la misma forma.
// Fuente oficial consultada: https://nodejs.org/api/http.html

import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { EvalsError } from './errors.ts';
import { validateJudgeResult } from './judge.ts';
import { assertRubric, createRubric } from './rubric.ts';
import type {
  JudgeInput,
  JudgePort,
  JudgeResult,
  ModelAttempt,
  ModelRequest,
  ModelRunner,
  Rubric,
} from './types.ts';

export interface FakeJudgeOptions {
  /** Nivel deseado (se redondea al nivel anclado inmediatamente inferior). */
  readonly score?: number;
  readonly scoresByCase?: Readonly<Record<string, number>>;
  readonly throwForCaseIds?: readonly string[];
  readonly corruptDigestForCaseIds?: readonly string[];
}

export interface FakeJudge extends JudgePort {
  readonly calls: readonly JudgeInput[];
}

function allowedLevel(rubric: Rubric, criterionId: string, requested: number): number {
  const criterion = rubric.criteria.find((item) => item.id === criterionId);
  if (criterion === undefined) {
    throw new EvalsError('invalid_option', `criterio desconocido: ${criterionId}`);
  }
  const levels = [...criterion.levels].sort((left, right) => left.score - right.score);
  const first = levels[0];
  if (first === undefined) throw new EvalsError('invalid_rubric', 'el criterio no tiene niveles');
  const below = levels.filter((level) => level.score <= requested).at(-1);
  return (below ?? first).score;
}

function resultFor(rubric: Rubric, requested: number, digest = rubric.digest): JudgeResult {
  return {
    rubricDigest: digest,
    scores: rubric.criteria.map((criterion) => ({
      criterionId: criterion.id,
      level: allowedLevel(rubric, criterion.id, requested),
    })),
    rationale: 'dictamen generado por el juez falso',
  };
}

export function createFakeJudge(options: FakeJudgeOptions = {}): FakeJudge {
  const calls: JudgeInput[] = [];
  return {
    calls,
    judge(input: JudgeInput): JudgeResult {
      assertRubric(input.rubric);
      calls.push({ ...input });
      if (options.throwForCaseIds?.includes(input.caseId) === true) {
        throw new EvalsError('judge_failed', 'fallo simulado del juez');
      }
      const requested = options.scoresByCase?.[input.caseId] ?? options.score ?? 3;
      const digest = options.corruptDigestForCaseIds?.includes(input.caseId) === true
        ? '0'.repeat(64)
        : input.rubricDigest;
      return validateJudgeResult(resultFor(input.rubric, requested, digest), input.rubric);
    },
  };
}

export interface FakeModelRunnerOptions {
  readonly outputs?: Readonly<Record<string, string | null>>;
  readonly defaultOutput?: string | null;
  readonly throwForCaseIds?: readonly string[];
}

export interface FakeModelRunner extends ModelRunner {
  readonly calls: readonly ModelRequest[];
}

export function createFakeModelRunner(options: FakeModelRunnerOptions = {}): FakeModelRunner {
  const calls: ModelRequest[] = [];
  return {
    calls,
    run(input: ModelRequest): ModelAttempt {
      calls.push({ ...input });
      if (options.throwForCaseIds?.includes(input.caseId) === true) {
        throw new EvalsError('runner_failed', 'fallo simulado del modelo');
      }
      const output = options.outputs?.[input.caseId] ?? options.defaultOutput ?? null;
      return { caseId: input.caseId, output };
    },
  };
}

export interface FakeHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

export interface FakeJudgeServerOptions {
  readonly score?: number;
  readonly failCaseIds?: readonly string[];
  readonly malformedCaseIds?: readonly string[];
  readonly mismatchCaseIds?: readonly string[];
}

export interface FakeJudgeServer {
  readonly baseUrl: string;
  readonly requests: readonly FakeHttpRequest[];
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(payload));
}

/** Juez HTTP falso en loopback y puerto efímero; nunca lee credenciales. */
export function createFakeJudgeServer(options: FakeJudgeServerOptions = {}): Promise<FakeJudgeServer> {
  const requests: FakeHttpRequest[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      requests.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers as Readonly<Record<string, string | string[] | undefined>>,
        body,
      });
      if (request.method !== 'POST' || request.url !== '/judge') {
        sendJson(response, 404, { error: 'ruta_no_encontrada' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        sendJson(response, 400, { error: 'json_invalido' });
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendJson(response, 400, { error: 'cuerpo_invalido' });
        return;
      }
      const payload = parsed as Record<string, unknown>;
      const caseId = typeof payload['caseId'] === 'string' ? payload['caseId'] : '';
      if (options.failCaseIds?.includes(caseId) === true) {
        sendJson(response, 500, { error: 'fallo_simulado_del_juez' });
        return;
      }
      if (options.malformedCaseIds?.includes(caseId) === true) {
        response.statusCode = 200;
        response.setHeader('content-type', 'application/json');
        response.end('{"rubricDigest":');
        return;
      }
      // Tras JSON la rúbrica no está congelada: se valida y reconstruye, igual
      // que haría cualquier juez que recibe el body por la red.
      const rubric = createRubric(payload['rubric'] as never);
      const digest = options.mismatchCaseIds?.includes(caseId) === true
        ? '1'.repeat(64)
        : rubric.digest;
      sendJson(response, 200, resultFor(rubric, options.score ?? 3, digest));
    })().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: 'fallo_del_servidor_falso' });
      else response.end();
    });
  });

  return new Promise<FakeJudgeServer>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new EvalsError('transport', 'no se pudo abrir el juez HTTP falso'));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        requests,
        close: () =>
          new Promise<void>((resolveClose, rejectClose) => {
            server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
            server.closeAllConnections();
          }),
      });
    });
  });
}
