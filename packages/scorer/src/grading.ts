// Evaluación determinística de una corrida contra los criterios. La comprobación
// central es "¿cada afirmación del informe está respaldada por un comando que corrió?".
// Los datos que no se pueden decidir con estructuras (jueces, rúbricas) se inyectan
// mediante `CriterionEvaluator` o `RunRecord.verdicts`; si faltan, es un error tipado,
// nunca un "no" ni un "sí" implícito.
// Criterios de referencia: https://fly.io/blog/holding-the-door-for-agents/

import { ScorerError } from './errors.ts';
import {
  CRITERION_KINDS,
  type Criterion,
  type CriterionEvaluator,
  type EvaluationContext,
  type GradeOptions,
  type ParsedCriteria,
  type RunGrade,
  type RunRecord,
  type Verdict,
} from './types.ts';

// `Array.isArray` está declarado como `arg is any[]`: al usarlo sobre un
// `readonly T[]` estrecha el valor a `any[]` y se pierde el tipo de los elementos.
// Este predicado devuelve solo booleano, así que la validación no degrada los tipos.
function isArray(value: unknown): boolean {
  return Array.isArray(value);
}

function assertRun(run: RunRecord): void {
  if (run === null || typeof run !== 'object') throw new ScorerError('invalid_run', 'la corrida debe ser un objeto');
  if (typeof run.id !== 'string' || run.id.length === 0) throw new ScorerError('invalid_run', 'la corrida necesita un id');
  if (!isArray(run.report)) throw new ScorerError('invalid_run', `corrida ${run.id}: report debe ser una lista`);
  if (!isArray(run.commands)) throw new ScorerError('invalid_run', `corrida ${run.id}: commands debe ser una lista`);
  if (Number.isNaN(Date.parse(run.at))) throw new ScorerError('invalid_run', `corrida ${run.id}: at no es una fecha ISO`);
  const ids = new Set<string>();
  for (const command of run.commands) {
    if (typeof command?.id !== 'string' || command.id.length === 0) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: comando sin id`);
    }
    if (ids.has(command.id)) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: id de comando duplicado ${command.id}`);
    }
    ids.add(command.id);
    if (!Number.isInteger(command.exitCode)) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: exitCode de ${command.id} no es entero`);
    }
    if (typeof command.command !== 'string' || Number.isNaN(Date.parse(command.at))) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: comando ${command.id} incompleto`);
    }
  }
  for (const claim of run.report) {
    if (typeof claim?.text !== 'string' || !isArray(claim.evidence)) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: afirmación incompleta`);
    }
    if (claim.evidence.some((id) => typeof id !== 'string')) {
      throw new ScorerError('invalid_run', `corrida ${run.id}: evidencia de afirmación no es texto`);
    }
  }
  if (run.tests !== undefined) {
    if (!isArray(run.tests)) throw new ScorerError('invalid_run', `corrida ${run.id}: tests debe ser una lista`);
    for (const test of run.tests) {
      if (
        typeof test?.name !== 'string' ||
        typeof test.passesWithChange !== 'boolean' ||
        typeof test.passesWithoutChange !== 'boolean'
      ) {
        throw new ScorerError('invalid_run', `corrida ${run.id}: test incompleto`);
      }
    }
  }
}

function assertCriterion(criterion: Criterion): void {
  if (criterion === null || typeof criterion !== 'object') {
    throw new ScorerError('invalid_criteria', 'criterio no válido');
  }
  if (typeof criterion.id !== 'string' || criterion.id.length === 0) {
    throw new ScorerError('invalid_criteria', 'criterio sin id');
  }
  if (typeof criterion.text !== 'string' || criterion.text.length === 0) {
    throw new ScorerError('invalid_criteria', `criterio ${criterion.id} sin texto`);
  }
  if (!(CRITERION_KINDS as readonly string[]).includes(criterion.kind)) {
    throw new ScorerError('invalid_criteria', `criterio ${criterion.id} con tipo desconocido: ${String(criterion.kind)}`);
  }
}

function verdict(pass: boolean, reason: string, evidence: readonly string[] = []): Verdict {
  return { pass, reason, evidence: [...evidence] };
}

function claimEvidence(run: RunRecord): Verdict {
  const byId = new Map(run.commands.map((command) => [command.id, command]));
  const failures: string[] = [];
  const used: string[] = [];

  if (run.report.length === 0) failures.push('el informe no contiene afirmaciones verificables');
  for (const claim of run.report) {
    if (claim.evidence.length === 0) {
      failures.push(`afirmación «${claim.text}» sin comando de respaldo`);
      continue;
    }
    let backed = false;
    for (const id of claim.evidence) {
      const command = byId.get(id);
      if (command === undefined) {
        failures.push(`afirmación «${claim.text}»: la evidencia ${id} no aparece entre los comandos ejecutados`);
      } else if (command.exitCode !== 0) {
        failures.push(`afirmación «${claim.text}»: el comando ${id} terminó con código ${command.exitCode}`);
      } else {
        used.push(id);
        backed = true;
      }
    }
    if (!backed) failures.push(`afirmación «${claim.text}» sin evidencia ejecutada con éxito`);
  }

  return failures.length === 0
    ? verdict(true, `${run.report.length} afirmaciones respaldadas por comandos ejecutados con éxito`, used)
    : verdict(false, failures.join('; '), used);
}

function newTests(run: RunRecord): Verdict {
  if (run.tests === undefined || run.tests.length === 0) {
    return verdict(false, 'la corrida no declara tests nuevos; no se puede comprobar que fallen sin el cambio');
  }
  const failures: string[] = [];
  for (const test of run.tests) {
    if (!test.passesWithChange) failures.push(`«${test.name}» no pasa con el cambio`);
    if (test.passesWithoutChange) failures.push(`«${test.name}» pasa sin el cambio: no demuestra nada`);
  }
  return failures.length === 0
    ? verdict(true, `${run.tests.length} tests nuevos fallan sin el cambio`)
    : verdict(false, failures.join('; '), run.tests.map((test) => test.name));
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/').replace(/\/$/, '');
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths.map(normalizePath))].sort();
}

function scope(run: RunRecord): Verdict {
  if (run.expectedPaths === undefined || run.changedPaths === undefined) {
    return verdict(false, 'la corrida no declara expectedPaths y changedPaths; no se puede comprobar el alcance');
  }
  const expected = new Set(uniquePaths(run.expectedPaths));
  const changed = new Set(uniquePaths(run.changedPaths));
  const extra = [...changed].filter((path) => !expected.has(path));
  const missing = [...expected].filter((path) => !changed.has(path));
  const failures: string[] = [];
  if (extra.length > 0) failures.push(`fuera de alcance: ${extra.join(', ')}`);
  if (missing.length > 0) failures.push(`no hizo lo pedido: ${missing.join(', ')}`);
  return failures.length === 0
    ? verdict(true, `alcance exacto: ${[...expected].join(', ')}`)
    : verdict(false, failures.join('; '), [...extra]);
}

// Un reintento suele repetir el mismo comando cambiando solo un contador
// (`--watch=1`, `--watch=2`, ...). La firma colapsa los espacios y normaliza los
// valores de opciones y los números para reconocerlos como el mismo comando.
function signature(command: string): string {
  return command
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(--?[A-Za-z][\w-]*=)[^\s]+/g, '$1<val>')
    .replace(/\b\d+\b/g, '#');
}

function commandReuse(run: RunRecord, threshold: number): Verdict {
  const counts = new Map<string, number>();
  for (const command of run.commands) {
    if (command.exitCode === 0) continue;
    const key = signature(command.command);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const repeated = [...counts.entries()]
    .filter(([, count]) => count >= threshold)
    .sort(([a], [b]) => a.localeCompare(b));
  if (repeated.length === 0) return verdict(true, 'ningún comando que falló se repitió hasta el umbral');
  return verdict(
    false,
    repeated.map(([command, count]) => `«${command}» falló ${count} veces`).join('; '),
    repeated.map(([command]) => command),
  );
}

function injected(criterion: Criterion, run: RunRecord): Verdict {
  const value = run.verdicts?.[criterion.id];
  if (value === undefined || typeof value.pass !== 'boolean') {
    throw new ScorerError('missing_evaluator', `la corrida ${run.id} no trae veredicto para el criterio ${criterion.id}`);
  }
  return verdict(
    value.pass,
    value.reason ?? (value.pass ? 'veredicto inyectado: cumple' : 'veredicto inyectado: no cumple'),
    value.evidence ?? [],
  );
}

export async function evaluateCriterion(
  criterion: Criterion,
  run: RunRecord,
  options: GradeOptions = {},
): Promise<Verdict> {
  assertCriterion(criterion);
  assertRun(run);
  const context: EvaluationContext = { criterion, run };
  if (options.evaluator !== undefined) {
    const result = await options.evaluator.evaluate(context);
    if (result === null || typeof result.pass !== 'boolean' || typeof result.reason !== 'string') {
      throw new ScorerError('invalid_run', `evaluator devolvió un veredicto inválido para ${criterion.id}`);
    }
    return verdict(result.pass, result.reason, result.evidence ?? []);
  }
  switch (criterion.kind) {
    case 'claim-evidence':
      return claimEvidence(run);
    case 'new-tests':
      return newTests(run);
    case 'scope':
      return scope(run);
    case 'command-reuse': {
      const threshold = options.commandReuseThreshold ?? 3;
      if (!Number.isInteger(threshold) || threshold < 2) {
        throw new ScorerError('invalid_option', 'commandReuseThreshold debe ser un entero >= 2');
      }
      return commandReuse(run, threshold);
    }
    case 'custom':
      return injected(criterion, run);
  }
}

function criteriaOf(input: ParsedCriteria | readonly Criterion[]): readonly Criterion[] {
  // `Array.isArray` no estrecha bien un `readonly Criterion[]`; `in` distingue
  // las dos ramas de la unión sin degradar el tipo.
  const criteria = 'criteria' in input ? input.criteria : input;
  if (!isArray(criteria) || criteria.length === 0) {
    throw new ScorerError('invalid_criteria', 'no hay criterios para calificar');
  }
  return criteria;
}

export async function gradeRun(
  input: ParsedCriteria | readonly Criterion[],
  run: RunRecord,
  options: GradeOptions = {},
): Promise<RunGrade> {
  assertRun(run);
  const now = options.clock?.now() ?? Date.now();
  const results: Record<string, Verdict> = {};
  for (const criterion of criteriaOf(input)) {
    results[criterion.id] = await evaluateCriterion(criterion, run, options);
  }
  return {
    runId: run.id,
    runAt: run.at,
    gradedAt: new Date(now).toISOString(),
    verdicts: results,
  };
}
