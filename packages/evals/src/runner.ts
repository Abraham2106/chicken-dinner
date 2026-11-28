// Runner puro de evaluación: toda entrada y salida pasa por puertos inyectados
// (`ModelRunner`, `JudgePort`, checks). Sin fetch, sin reloj, sin sistema de
// archivos. La suite se comprueba antes y después de la corrida; el modelo ve
// solo el prompt y el juez solo prompt + salida + rúbrica.

import { EvalsError, isEvalsError } from './errors.ts';
import { applyPrecedence, evaluateDeterministic } from './deterministic.ts';
import { evaluateJudge } from './judge.ts';
import { assertRubric } from './rubric.ts';
import { isSealed } from './sealed.ts';
import type {
  CaseError,
  CaseVerdict,
  DeterministicCheck,
  EvalDeps,
  FailureLabel,
  JudgePort,
  Rubric,
  SealedSuite,
  SuiteOptions,
  SuiteReport,
  WilsonInterval,
} from './types.ts';
import { DEFAULT_CONFIDENCE, wilsonInterval } from './wilson.ts';
import { deepFreeze, isRecord, requireNonEmpty, unique } from './util.ts';

export interface CaseEvaluationInput {
  readonly caseId: string;
  readonly prompt: string;
  readonly output: string | null;
  readonly skipped?: boolean;
}

export interface CaseEvalDeps {
  readonly rubric: Rubric;
  readonly judge: JudgePort;
  readonly checks?: readonly DeterministicCheck[];
}

/** Evalúa un caso: determinista primero, juez después, código siempre por encima. */
export async function evaluateCase(input: CaseEvaluationInput, deps: CaseEvalDeps): Promise<CaseVerdict> {
  const caseId = requireNonEmpty(input.caseId, 'caseId');
  const prompt = requireNonEmpty(input.prompt, 'prompt');
  if (input.skipped === true || input.output === null) {
    return {
      caseId,
      verdict: 'skipped',
      source: 'none',
      labels: [],
      score: null,
      detail: 'sin salida del modelo: caso omitido',
    };
  }
  if (typeof input.output !== 'string') {
    throw new EvalsError('invalid_option', 'output debe ser una cadena o null');
  }
  const deterministic = await evaluateDeterministic(deps.checks ?? [], {
    caseId,
    prompt,
    output: input.output,
  });
  // El código anula al juez: si hay un fallo determinista, ni se le llama.
  if (deterministic.outcome === 'fail') {
    const precedence = applyPrecedence(deterministic, null);
    return {
      caseId,
      verdict: 'fail',
      source: precedence.source,
      labels: precedence.labels,
      score: precedence.score,
      detail: precedence.detail,
    };
  }
  const judgeVerdict = await evaluateJudge(deps.judge, deps.rubric, { caseId, prompt, output: input.output });
  // Se vuelve a aplicar la precedencia aunque el determinista haya pasado:
  // la decisión final siempre pasa por la misma regla, sin ramas especiales.
  const precedence = applyPrecedence(deterministic, judgeVerdict);
  return {
    caseId,
    verdict: precedence.outcome,
    source: precedence.source,
    labels: precedence.labels,
    score: precedence.score,
    detail: precedence.detail,
  };
}

interface ResolvedSuiteOptions {
  readonly confidence: number;
  readonly minLowerBound: number;
}

function resolveOptions(options: SuiteOptions): ResolvedSuiteOptions {
  const confidence = options.confidence ?? DEFAULT_CONFIDENCE;
  const minLowerBound = options.minLowerBound ?? 0.5;
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new EvalsError('invalid_option', 'confidence debe estar en (0, 1)');
  }
  if (typeof minLowerBound !== 'number' || !Number.isFinite(minLowerBound) || minLowerBound < 0 || minLowerBound > 1) {
    throw new EvalsError('invalid_option', 'minLowerBound debe estar en [0, 1]');
  }
  return { confidence, minLowerBound };
}

function errorForCase(caseId: string, cause: unknown): CaseError {
  return {
    caseId,
    code: isEvalsError(cause) ? cause.code : 'runner_failed',
    message: 'error al evaluar el caso; no se interpreta como rechazo',
  };
}

/** Agrega veredictos, aplica el intervalo de Wilson y decide el suite. */
export function summarizeSuite(
  suite: SealedSuite,
  verdicts: readonly CaseVerdict[],
  errors: readonly CaseError[],
  options: SuiteOptions = {},
  sealOk = true,
): SuiteReport {
  const resolved = resolveOptions(options);
  // Un suite malformado no debe provocar un crash: se agrega fail-closed.
  const cases = Array.isArray(suite.cases) ? suite.cases : [];
  const knownIds = new Set(cases.map((item) => item.id));
  const seenIds = new Set<string>();
  const validVerdicts = verdicts.filter((verdict) => {
    if (!knownIds.has(verdict.caseId) || seenIds.has(verdict.caseId)) return false;
    seenIds.add(verdict.caseId);
    return true;
  });
  const hasInvalidVerdicts = validVerdicts.length !== verdicts.length;

  // Un éxito es: pasar si el caso es positivo, o ser rechazado si es un control
  // negativo. La tasa alimenta Wilson con ambos tipos de caso.
  const successOf = (verdict: CaseVerdict): boolean => {
    const item = cases.find((candidate) => candidate.id === verdict.caseId);
    return item?.negative === true ? verdict.verdict === 'fail' : verdict.verdict === 'pass';
  };
  const passed = validVerdicts.filter(successOf).length;
  const skipped = validVerdicts.filter((item) => item.verdict === 'skipped').length;
  const failed = validVerdicts.length - passed - skipped;
  const wilson: WilsonInterval = wilsonInterval(passed, validVerdicts.length, resolved.confidence);
  const allSkipped = validVerdicts.length > 0 && skipped === validVerdicts.length;
  const partialSkip = skipped > 0 && !allSkipped;

  const negativeCases = cases.filter((item) => item.negative === true);
  const leaked: string[] = [];
  let rejected = 0;
  for (const item of negativeCases) {
    const verdict = validVerdicts.find((candidate) => candidate.caseId === item.id);
    // Un error o un skip NO cuenta como rechazo: un error de API nunca es un "no".
    if (verdict?.verdict === 'fail') rejected += 1;
    else leaked.push(item.id);
  }

  const labels: FailureLabel[] = [];
  const addLabel = (label: FailureLabel): void => {
    if (!labels.includes(label)) labels.push(label);
  };
  if (!sealOk) addLabel('seal_broken');
  if (hasInvalidVerdicts) addLabel('invalid_verdict');
  for (const verdict of validVerdicts) {
    const item = cases.find((candidate) => candidate.id === verdict.caseId);
    // Rechazar un control negativo es el comportamiento esperado: sus etiquetas
    // no son fallos del suite.
    if (item?.negative === true && verdict.verdict === 'fail') continue;
    for (const label of verdict.labels) addLabel(label);
  }
  if (validVerdicts.some((verdict) => verdict.verdict === 'fail' && !successOf(verdict))) addLabel('case_failed');
  if (allSkipped) addLabel('all_skipped');
  if (partialSkip) addLabel('partial_skip');
  if (validVerdicts.length === 0) addLabel('no_verdicts');
  if (errors.length > 0) addLabel('case_error');
  if (errors.some((item) => item.code === 'rubric_mismatch')) addLabel('rubric_mismatch');
  if (leaked.length > 0) addLabel('negative_control_leak');
  if (wilson.lower < resolved.minLowerBound) addLabel('wilson_below_threshold');

  const ok =
    sealOk &&
    labels.length === 0 &&
    errors.length === 0 &&
    validVerdicts.length === cases.length &&
    passed === cases.length &&
    leaked.length === 0 &&
    rejected === negativeCases.length &&
    wilson.lower >= resolved.minLowerBound;

  return deepFreeze({
    suiteId: suite.id,
    digest: suite.digest,
    sealOk,
    verdict: ok ? 'pass' : 'fail',
    labels: unique(labels),
    counts: {
      total: cases.length,
      passed,
      failed,
      skipped,
      errored: errors.length,
    },
    verdicts,
    errors,
    wilson,
    negativeControls: { total: negativeCases.length, rejected, leaked },
    allSkipped,
    thresholds: resolved,
  });
}

export interface EvalRunner {
  evaluateCase(input: CaseEvaluationInput): Promise<CaseVerdict>;
  evaluateSuite(suite: SealedSuite, options?: SuiteOptions): Promise<SuiteReport>;
}

/** Fábrica del runner. Sin I/O propia: las puertas se reciben por parámetro. */
export function createEvalRunner(deps: EvalDeps): EvalRunner {
  assertRubric(deps.rubric);
  const checks = [...(deps.checks ?? [])];
  const caseDeps: CaseEvalDeps = { rubric: deps.rubric, judge: deps.judge, checks };

  return {
    evaluateCase: (input) => evaluateCase(input, caseDeps),

    async evaluateSuite(suite, options = {}): Promise<SuiteReport> {
      const resolved = resolveOptions(options);
      if (!isSealed(suite)) {
        return summarizeSuite(suite, [], [], resolved, false);
      }
      const verdicts: CaseVerdict[] = [];
      const errors: CaseError[] = [];
      for (const item of suite.cases) {
        try {
          const attempt = await deps.model.run({ caseId: item.id, prompt: item.prompt });
          if (!isRecord(attempt) || attempt['caseId'] !== item.id) {
            throw new EvalsError('runner_failed', 'el modelo devolvió un intento inválido');
          }
          const output = attempt['output'];
          const skipped = attempt['skipped'];
          if (skipped !== undefined && typeof skipped !== 'boolean') {
            throw new EvalsError('runner_failed', 'skipped debe ser booleano');
          }
          if (output !== null && typeof output !== 'string') {
            throw new EvalsError('runner_failed', 'output debe ser una cadena o null');
          }
          verdicts.push(await evaluateCase({
            caseId: item.id,
            prompt: item.prompt,
            output,
            skipped: skipped === true,
          }, caseDeps));
        } catch (cause) {
          errors.push(errorForCase(item.id, cause));
        }
      }
      // Segunda comprobación: nadie puede alterar el suite mientras corría.
      const sealOk = isSealed(suite);
      return summarizeSuite(suite, verdicts, errors, resolved, sealOk);
    },
  };
}

/** Aplana los códigos de error para informes sin exponer `cause`. */
export function errorCodes(errors: readonly CaseError[]): readonly string[] {
  return unique(errors.map((item) => item.code));
}
