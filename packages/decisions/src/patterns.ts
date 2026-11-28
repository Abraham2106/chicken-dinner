// Patrones sobre el puerto Decider. En todos, el modelo juzga y el código
// decide; la traza deja constancia de las tres partes (código, modelo, humano).

import { DecisionError } from './errors.ts';
import { fanOut } from './fanout.ts';
import { choiceProbability, probabilityOf } from './judgments.ts';
import { classifyProbability, thresholdsFor } from './thresholds.ts';
import type { ProbabilityBand } from './thresholds.ts';
import { TraceBuilder } from './trace.ts';
import type { Decision, Trace } from './trace.ts';
import { effectivePolicy, isAnswered } from './types.ts';
import type {
  Answer,
  AnswerMap,
  ChoiceAnswer,
  ChoiceQuestion,
  Decider,
  FailPolicy,
  JudgmentResult,
  NoulQuestion,
  Question,
  Risk,
  Thresholds,
} from './types.ts';
import { evaluateTruthTable } from './truth-table.ts';
import type { TruthRow } from './truth-table.ts';

export interface ScreenItem<I> {
  readonly id: string;
  readonly value: I;
  readonly question: NoulQuestion;
}

export interface ScreenOptions<I, R> {
  readonly decider: Decider;
  readonly state: Readonly<Record<string, unknown>>;
  readonly items: readonly ScreenItem<I>[];
  readonly expensive: (item: I, trace: TraceBuilder) => Promise<R>;
  readonly risk?: Risk;
  readonly thresholds?: Thresholds;
  readonly onUnavailable?: FailPolicy;
  readonly model?: string;
}

export type ScreenOutcome<R> =
  | { readonly status: 'processed'; readonly value: R }
  | { readonly status: 'filed' }
  | { readonly status: 'quick_look' }
  | { readonly status: 'fallback'; readonly value: R | null; readonly reason: string };

type ScreenBand = ProbabilityBand | 'unavailable';

interface ClassifiedItem {
  readonly id: string;
  readonly band: ScreenBand;
  readonly policy: FailPolicy;
  readonly reason: string;
  readonly probability: number | null;
}

function classifyScreen<I>(
  items: readonly ScreenItem<I>[],
  answers: AnswerMap,
  thresholds: Thresholds,
  fallback: FailPolicy,
): readonly ClassifiedItem[] {
  return items.map((item) => {
    const result = answers[item.id];
    if (result === undefined) {
      return { id: item.id, band: 'unavailable', policy: fallback, reason: 'sin respuesta', probability: null };
    }
    if (!isAnswered(result)) {
      return {
        id: item.id,
        band: 'unavailable',
        policy: effectivePolicy(result, fallback),
        reason: result.reason,
        probability: null,
      };
    }
    if (result.answer.kind !== 'noul') {
      return {
        id: item.id,
        band: 'unavailable',
        policy: fallback,
        reason: 'la pregunta de pantalla no devolvió un Noul',
        probability: null,
      };
    }
    return {
      id: item.id,
      band: classifyProbability(probabilityOf(result.answer), thresholds),
      policy: fallback,
      reason: 'noul',
      probability: probabilityOf(result.answer),
    };
  });
}

// Pantalla Noul: una request con todas las preguntas; el paso caro corre solo
// para los "sí" claros. El "no" claro se archiva y la banda media va a una persona.
export async function screenWithNoul<I, R>(options: ScreenOptions<I, R>): Promise<Decision<readonly ScreenOutcome<R>[]>> {
  const builder = new TraceBuilder();
  const thresholds = options.thresholds ?? thresholdsFor(options.risk ?? 'medium');
  const fallback = options.onUnavailable ?? 'fail-open';
  const questions: Record<string, Question> = {};
  for (const item of options.items) questions[item.id] = item.question;
  builder.code('screen Noul', `${options.items.length} preguntas en una request`);

  const fan = await fanOut(
    options.decider,
    { state: options.state, questions, model: options.model },
    { trace: builder },
  );
  const byId = new Map(options.items.map((item) => [item.id, item]));
  const bands = classifyScreen(options.items, fan.answers, thresholds, fallback);
  const outcomes: ScreenOutcome<R>[] = [];

  for (const classified of bands) {
    const item = byId.get(classified.id);
    if (item === undefined) continue;
    if (classified.band === 'no') {
      builder.code(`${classified.id} · archivar`, `noul=${classified.probability} < ${thresholds.no}`);
      outcomes.push({ status: 'filed' });
    } else if (classified.band === 'middle') {
      builder.human(classified.id, `banda media (${classified.probability})`);
      outcomes.push({ status: 'quick_look' });
    } else if (classified.band === 'yes') {
      const value = await options.expensive(item.value, builder);
      builder.code(`${classified.id} · paso caro`, `noul=${classified.probability} > ${thresholds.yes}`);
      outcomes.push({ status: 'processed', value });
    } else if (classified.policy === 'fail-open') {
      builder.code(`${classified.id} · fail-open`, classified.reason);
      const value = await options.expensive(item.value, builder);
      outcomes.push({ status: 'fallback', value, reason: classified.reason });
    } else {
      builder.human(classified.id, `juicio no disponible: ${classified.reason}`);
      outcomes.push({ status: 'fallback', value: null, reason: classified.reason });
    }
  }
  return { outcome: outcomes, source: 'code', trace: builder.build() };
}

export interface ShadowOptions<I> {
  readonly decider: Decider;
  readonly state: Readonly<Record<string, unknown>>;
  readonly items: readonly ScreenItem<I>[];
  readonly risk?: Risk;
  readonly thresholds?: Thresholds;
  readonly onUnavailable?: FailPolicy;
  readonly model?: string;
}

export interface ShadowReport {
  readonly wouldProcess: readonly string[];
  readonly wouldHide: readonly string[];
  readonly wouldAsk: readonly string[];
  readonly unavailable: readonly string[];
  readonly trace: Trace;
}

// Modo sombra: ejecuta la misma lógica pero no toca el resultado real. Sólo
// registra qué habría ocultado, qué habría pasado y qué habría preguntado.
export async function shadowScreen<I>(options: ShadowOptions<I>): Promise<ShadowReport> {
  const builder = new TraceBuilder();
  const thresholds = options.thresholds ?? thresholdsFor(options.risk ?? 'medium');
  const fallback = options.onUnavailable ?? 'fail-open';
  const questions: Record<string, Question> = {};
  for (const item of options.items) questions[item.id] = item.question;
  builder.code('modo sombra', `${options.items.length} preguntas, sin efectos`);

  const fan = await fanOut(
    options.decider,
    { state: options.state, questions, model: options.model },
    { trace: builder },
  );
  const wouldProcess: string[] = [];
  const wouldHide: string[] = [];
  const wouldAsk: string[] = [];
  for (const classified of classifyScreen(options.items, fan.answers, thresholds, fallback)) {
    if (classified.band === 'yes') wouldProcess.push(classified.id);
    else if (classified.band === 'no') wouldHide.push(classified.id);
    else if (classified.band === 'middle') wouldAsk.push(classified.id);
    else if (classified.policy === 'fail-open') wouldProcess.push(classified.id);
    else wouldAsk.push(classified.id);
    builder.code(`${classified.id} · sombra`, classified.band);
  }
  return {
    wouldProcess,
    wouldHide,
    wouldAsk,
    unavailable: fan.unavailable,
    trace: builder.build(),
  };
}

export interface CompanionOptions<K extends string> {
  readonly decider: Decider;
  readonly state: Readonly<Record<string, unknown>>;
  readonly choice: ChoiceQuestion<K>;
  readonly noul: NoulQuestion;
  readonly noulKey?: string;
  readonly risk?: Risk;
  readonly thresholds?: Thresholds;
  readonly productSure?: number;
  readonly onUnavailable?: FailPolicy;
  readonly model?: string;
}

export type CompanionOutcome<K extends string> =
  | { readonly status: 'routed'; readonly choice: K }
  | { readonly status: 'general_inbox' }
  | { readonly status: 'agent'; readonly suggested: K | null };

interface NoulReading {
  readonly band: ScreenBand;
  readonly policy: FailPolicy;
  readonly reason: string;
  readonly probability: number | null;
}

function readNoul(result: JudgmentResult<Answer> | undefined, fallback: FailPolicy, thresholds: Thresholds): NoulReading {
  if (result === undefined) return { band: 'unavailable', policy: fallback, reason: 'sin respuesta', probability: null };
  if (!isAnswered(result)) {
    return { band: 'unavailable', policy: effectivePolicy(result, fallback), reason: result.reason, probability: null };
  }
  if (result.answer.kind !== 'noul') {
    return {
      band: 'unavailable',
      policy: fallback,
      reason: 'la pregunta compañera no devolvió un Noul',
      probability: null,
    };
  }
  const probability = probabilityOf(result.answer);
  return { band: classifyProbability(probability, thresholds), policy: fallback, reason: 'noul', probability };
}

function readChoice<K extends string>(
  result: JudgmentResult<Answer> | undefined,
): { readonly answer: ChoiceAnswer<K> | null; readonly value: number | null } {
  if (result === undefined || !isAnswered(result) || result.answer.kind !== 'choice') {
    return { answer: null, value: null };
  }
  const answer = result.answer as ChoiceAnswer<K>;
  return { answer, value: choiceProbability(answer) };
}

// Noul compañera: Choice y Noul van juntos en una request; el Noul se lee
// primero y decide si el Choice tiene derecho a existir.
export async function companionNoul<K extends string>(options: CompanionOptions<K>): Promise<Decision<CompanionOutcome<K>>> {
  const key = options.noulKey ?? 'about_any';
  if (key === 'product') throw new DecisionError('invalid_option', 'noulKey no puede ser "product"');
  const productSure = options.productSure ?? 0.7;
  const thresholds = options.thresholds ?? thresholdsFor(options.risk ?? 'medium');
  const fallback = options.onUnavailable ?? 'fail-closed';
  const builder = new TraceBuilder();
  const questions: Record<string, Question> = { product: options.choice, [key]: options.noul };

  const fan = await fanOut(
    options.decider,
    { state: options.state, questions, model: options.model },
    { trace: builder },
  );
  const reading = readNoul(fan.answers[key], fallback, thresholds);
  const picked = readChoice<K>(fan.answers['product']);
  builder.code('Noul primero', `${reading.band} · umbrales ${thresholds.no}/${thresholds.yes}`);

  if (reading.band === 'no') {
    builder.code('Choice ignorado', 'Noul claro no');
    return { outcome: { status: 'general_inbox' }, source: 'model', trace: builder.build() };
  }

  if (reading.band === 'unavailable') {
    if (reading.policy === 'fail-open' && picked.answer !== null && picked.value !== null && picked.value >= productSure) {
      builder.human('Noul ausente', `fail-open: usa Choice ${picked.answer.choice}`);
      return {
        outcome: { status: 'routed', choice: picked.answer.choice },
        source: 'fallback',
        trace: builder.build(),
      };
    }
    builder.human('Noul ausente', `${reading.reason}; Choice queda como sugerencia`);
    return {
      outcome: { status: 'agent', suggested: picked.answer?.choice ?? null },
      source: 'human',
      trace: builder.build(),
    };
  }

  if (picked.answer !== null && picked.value !== null && picked.value >= productSure) {
    builder.code('enrutar', `${picked.answer.choice} = ${picked.value}`);
    return { outcome: { status: 'routed', choice: picked.answer.choice }, source: 'model', trace: builder.build() };
  }
  builder.human('no resuelto', `Noul ${reading.probability}, Choice sin claridad; se pasa sugerencia`);
  return { outcome: { status: 'agent', suggested: picked.answer?.choice ?? null }, source: 'human', trace: builder.build() };
}

export const GATE_THRESHOLDS: Thresholds = { yes: 0.9, no: 0.1 };

export function gateRows<O>(
  keys: readonly string[],
  approve: O,
  block: O,
  review: O,
  thresholds: Thresholds = GATE_THRESHOLDS,
): readonly TruthRow<O>[] {
  if (keys.length === 0) throw new DecisionError('invalid_option', 'el gate necesita al menos un chequeo');
  return [
    {
      label: 'bloquear',
      when: keys.map((key) => ({ kind: 'atMost' as const, key, value: thresholds.no })),
      exit: block,
    },
    {
      label: 'aprobar',
      when: keys.map((key) => ({ kind: 'atLeast' as const, key, value: thresholds.yes })),
      exit: approve,
    },
    { label: 'revisar', when: [], exit: review },
  ];
}

export interface GateOptions<O> {
  readonly decider: Decider;
  readonly state: Readonly<Record<string, unknown>>;
  readonly checks: Readonly<Record<string, NoulQuestion>>;
  readonly approve: O;
  readonly block: O;
  readonly review: O;
  readonly facts?: Readonly<Record<string, string | number | boolean | null>>;
  readonly rows?: readonly TruthRow<O>[];
  readonly risk?: Risk;
  readonly thresholds?: Thresholds;
  readonly onUnavailable?: FailPolicy;
  readonly model?: string;
}

export interface GateResult<O> {
  readonly row: string;
  readonly exit: O;
}

// Gate de herramientas: los hechos los calcula el código, las dudas las
// juzga el modelo, y una tabla de verdad declarativa produce la salida.
export async function gateDecision<O>(options: GateOptions<O>): Promise<Decision<GateResult<O>>> {
  const keys = Object.keys(options.checks);
  if (keys.length === 0) throw new DecisionError('invalid_option', 'el gate necesita al menos un chequeo');
  const thresholds = options.thresholds ?? (options.risk === undefined ? GATE_THRESHOLDS : thresholdsFor(options.risk));
  const fallback = options.onUnavailable ?? 'fail-closed';
  const rows = options.rows ?? gateRows(keys, options.approve, options.block, options.review, thresholds);
  const builder = new TraceBuilder();
  const questions: Record<string, Question> = { ...options.checks };

  const fan = await fanOut(
    options.decider,
    { state: options.state, questions, model: options.model },
    { trace: builder },
  );
  if (fan.unavailable.length > 0) {
    if (fallback === 'fail-open') {
      builder.human('gate fail-open', `sin juicio: ${fan.unavailable.join(', ')}`);
      return { outcome: { row: 'fail-open', exit: options.approve }, source: 'fallback', trace: builder.build() };
    }
    builder.human('gate a revisión', `sin juicio: ${fan.unavailable.join(', ')}`);
    return { outcome: { row: 'juicio-no-disponible', exit: options.review }, source: 'human', trace: builder.build() };
  }

  const probabilities: Record<string, number> = {};
  for (const key of keys) {
    const result = fan.answers[key];
    if (result !== undefined && isAnswered(result) && result.answer.kind === 'noul') {
      probabilities[key] = probabilityOf(result.answer);
    }
  }
  const table = evaluateTruthTable(rows, {
    facts: options.facts ?? {},
    probabilities,
  });
  builder.merge(table.trace);
  if (table.status === 'matched') {
    return { outcome: { row: table.row, exit: table.exit }, source: 'code', trace: builder.build() };
  }
  builder.human('gate a revisión', table.status);
  return { outcome: { row: table.status, exit: options.review }, source: 'human', trace: builder.build() };
}
