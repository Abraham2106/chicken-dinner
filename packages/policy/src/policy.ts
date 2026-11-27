// Motor de reglas declarativas. Un documento JSON describe reglas allow / deny /
// require-approval sobre acciones tipadas. Orden de evaluación:
//   1. si alguna regla deny coincide, gana deny (la prioridad no cambia eso);
//   2. si no, gana require-approval si alguna coincide;
//   3. si no, gana allow si alguna coincide;
//   4. si ninguna coincide, aplica "default" (por omisión, deny).
// Dentro del mismo efecto gana la de mayor prioridad. La decisión lleva todas las
// coincidencias y una explicación en texto, pensada para auditoría.

import {
  ACTION_KINDS,
  EFFECTS,
  SUBJECT_KEYS,
  type Action,
  type ActionKind,
  type AttributeValue,
  type Decision,
  type Effect,
  type MatchedRule,
  type Subject,
  type SubjectKey,
} from './types.ts';
import { compileGlob } from './glob.ts';
import { parseBudgetRules, type BudgetRule } from './budget.ts';
import {
  expectEnum,
  expectNumber,
  expectPrimitive,
  expectRecord,
  expectString,
  fail,
  listOf,
  parseCost,
  rejectUnknownKeys,
} from './validate.ts';

const COMPARE_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne'] as const;
type CompareOp = (typeof COMPARE_OPS)[number];
const ESTIMATE_FIELDS = ['calls', 'tokens', 'usd'] as const;
const RANK: Record<Effect, number> = { deny: 0, 'require-approval': 1, allow: 2 };

type Predicate = (action: Action) => boolean;
type AttributeTest = (value: AttributeValue | undefined) => boolean;

// Forma JSON de un matcher de atributo: valor literal, {glob}, {oneOf} o {exists}.
export type AttributeMatcher =
  | AttributeValue
  | { glob: string }
  | { oneOf: AttributeValue[] }
  | { exists: boolean };

// Condición numérica. path: "estimate.calls|tokens|usd" o "attributes.<clave>".
export interface NumericCondition {
  path: string;
  op: CompareOp;
  value: number;
}

export interface MatchDocument {
  kind?: ActionKind | ActionKind[];
  name?: string | string[];
  subject?: Partial<Record<SubjectKey, string>>;
  attributes?: Record<string, AttributeMatcher>;
  conditions?: NumericCondition[];
}

export interface RuleDocument {
  id: string;
  effect: Effect;
  priority?: number;
  description?: string;
  // Sin "when" la regla coincide con cualquier acción.
  when?: MatchDocument;
}

export interface PolicyDocument {
  id: string;
  version: 1;
  default?: Effect;
  rules: RuleDocument[];
  budgets?: BudgetRule[];
}

export interface CompiledRule {
  id: string;
  effect: Effect;
  priority: number;
  description: string | undefined;
  index: number;
  matches: Predicate;
}

export interface CompiledPolicy {
  id: string;
  defaultEffect: Effect;
  rules: CompiledRule[];
  budgets: BudgetRule[];
}

function parseSubject(value: unknown, path: string): Subject {
  if (value === undefined) return {};
  const record = expectRecord(value, path, 'invalid_action');
  const subject: Subject = {};
  for (const [key, raw] of Object.entries(record)) {
    const k = expectEnum(key, SUBJECT_KEYS, `${path}.${key}`, 'invalid_action');
    subject[k] = expectString(raw, `${path}.${key}`, 'invalid_action');
  }
  return subject;
}

// Valida una acción de entrada (JSON o de código) y la normaliza.
export function parseAction(input: unknown): Action {
  const record = expectRecord(input, '$', 'invalid_action');
  rejectUnknownKeys(record, ['kind', 'name', 'subject', 'attributes', 'estimate'], '$', 'invalid_action');
  const kind = expectEnum(record.kind, ACTION_KINDS, '$.kind', 'invalid_action');
  const name = expectString(record.name, '$.name', 'invalid_action');
  const subject = parseSubject(record.subject, '$.subject');
  const attributes: Record<string, AttributeValue> = {};
  if (record.attributes !== undefined) {
    const attrs = expectRecord(record.attributes, '$.attributes', 'invalid_action');
    for (const [key, value] of Object.entries(attrs)) {
      attributes[key] = expectPrimitive(value, `$.attributes.${key}`, 'invalid_action');
    }
  }
  const estimate = record.estimate === undefined ? undefined : parseCost(record.estimate, '$.estimate', 'invalid_action');
  return { kind, name, subject, attributes, estimate };
}

function compileAttributeTest(raw: unknown, path: string): AttributeTest {
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    const literal: AttributeValue = raw;
    return (value) => value === literal;
  }
  const record = expectRecord(raw, path, 'invalid_policy');
  const keys = Object.keys(record);
  if (keys.length !== 1) {
    fail('invalid_policy', path, 'un matcher de atributo lleva exactamente una clave: glob, oneOf o exists');
  }
  if (record.glob !== undefined) {
    const glob = compileGlob(expectString(record.glob, `${path}.glob`, 'invalid_policy'));
    return (value) => typeof value === 'string' && glob(value);
  }
  if (record.oneOf !== undefined) {
    const options = listOf(record.oneOf, `${path}.oneOf`, 'invalid_policy')
      .map((option, i) => expectPrimitive(option, `${path}.oneOf[${i}]`, 'invalid_policy'));
    return (value) => value !== undefined && options.includes(value);
  }
  if (record.exists !== undefined) {
    if (typeof record.exists !== 'boolean') fail('invalid_policy', `${path}.exists`, 'se esperaba un booleano');
    const want = record.exists;
    return (value) => (value !== undefined) === want;
  }
  return fail('invalid_policy', path, `matcher de atributo desconocido: ${keys[0] ?? ''}`);
}

function numericReader(field: string, path: string): (action: Action) => number | undefined {
  if (field.startsWith('estimate.')) {
    const name = field.slice('estimate.'.length);
    const known = ESTIMATE_FIELDS.find((f) => f === name);
    if (known === undefined) fail('invalid_policy', path, `campo de estimate desconocido: "${name}"`);
    return (action) => action.estimate?.[known];
  }
  if (field.startsWith('attributes.')) {
    const key = field.slice('attributes.'.length);
    if (key === '') fail('invalid_policy', path, 'falta la clave del atributo');
    return (action) => {
      const value = action.attributes[key];
      return typeof value === 'number' ? value : undefined;
    };
  }
  return fail('invalid_policy', path, 'la ruta debe empezar por "estimate." o "attributes."');
}

function compare(op: CompareOp, left: number, right: number): boolean {
  switch (op) {
    case 'gt':
      return left > right;
    case 'gte':
      return left >= right;
    case 'lt':
      return left < right;
    case 'lte':
      return left <= right;
    case 'eq':
      return left === right;
    case 'ne':
      return left !== right;
  }
}

function compileCondition(raw: unknown, path: string): Predicate {
  const record = expectRecord(raw, path, 'invalid_policy');
  rejectUnknownKeys(record, ['path', 'op', 'value'], path, 'invalid_policy');
  const read = numericReader(expectString(record.path, `${path}.path`, 'invalid_policy'), `${path}.path`);
  const op = expectEnum(record.op, COMPARE_OPS, `${path}.op`, 'invalid_policy');
  const value = expectNumber(record.value, `${path}.value`, 'invalid_policy');
  return (action) => {
    const left = read(action);
    return left !== undefined && compare(op, left, value);
  };
}

// Un bloque "when" es la conjunción (AND) de sus matchers presentes.
function compileMatch(raw: unknown, path: string): Predicate {
  const record = expectRecord(raw, path, 'invalid_policy');
  rejectUnknownKeys(record, ['kind', 'name', 'subject', 'attributes', 'conditions'], path, 'invalid_policy');
  const predicates: Predicate[] = [];

  if (record.kind !== undefined) {
    const kinds = listOf(record.kind, `${path}.kind`, 'invalid_policy')
      .map((kind) => expectEnum(kind, ACTION_KINDS, `${path}.kind`, 'invalid_policy'));
    predicates.push((action) => kinds.includes(action.kind));
  }

  if (record.name !== undefined) {
    const globs = listOf(record.name, `${path}.name`, 'invalid_policy')
      .map((pattern) => compileGlob(expectString(pattern, `${path}.name`, 'invalid_policy')));
    predicates.push((action) => globs.some((glob) => glob(action.name)));
  }

  if (record.subject !== undefined) {
    const subjectMatch = expectRecord(record.subject, `${path}.subject`, 'invalid_policy');
    for (const [key, pattern] of Object.entries(subjectMatch)) {
      const k = expectEnum(key, SUBJECT_KEYS, `${path}.subject.${key}`, 'invalid_policy');
      const glob = compileGlob(expectString(pattern, `${path}.subject.${key}`, 'invalid_policy'));
      predicates.push((action) => {
        const value = action.subject[k];
        return value !== undefined && glob(value);
      });
    }
  }

  if (record.attributes !== undefined) {
    const attrs = expectRecord(record.attributes, `${path}.attributes`, 'invalid_policy');
    for (const [key, matcher] of Object.entries(attrs)) {
      const test = compileAttributeTest(matcher, `${path}.attributes.${key}`);
      predicates.push((action) => test(action.attributes[key]));
    }
  }

  if (record.conditions !== undefined) {
    const conditions = listOf(record.conditions, `${path}.conditions`, 'invalid_policy');
    conditions.forEach((raw, i) => predicates.push(compileCondition(raw, `${path}.conditions[${i}]`)));
  }

  return (action) => predicates.every((predicate) => predicate(action));
}

function compileRule(raw: unknown, index: number, path: string, seen: Set<string>): CompiledRule {
  const record = expectRecord(raw, path, 'invalid_policy');
  rejectUnknownKeys(record, ['id', 'effect', 'priority', 'description', 'when'], path, 'invalid_policy');
  const id = expectString(record.id, `${path}.id`, 'invalid_policy');
  if (seen.has(id)) fail('invalid_policy', `${path}.id`, `id de regla duplicado "${id}"`);
  seen.add(id);
  const effect = expectEnum(record.effect, EFFECTS, `${path}.effect`, 'invalid_policy');
  const priority = record.priority === undefined
    ? 0
    : expectNumber(record.priority, `${path}.priority`, 'invalid_policy', { integer: true });
  const description = record.description === undefined
    ? undefined
    : expectString(record.description, `${path}.description`, 'invalid_policy');
  const matches: Predicate = record.when === undefined ? () => true : compileMatch(record.when, `${path}.when`);
  return { id, effect, priority, description, index, matches };
}

// Valida y compila un documento de política (objeto ya parseado).
export function parsePolicy(input: unknown): CompiledPolicy {
  const doc = expectRecord(input, '$', 'invalid_policy');
  rejectUnknownKeys(doc, ['id', 'version', 'default', 'rules', 'budgets'], '$', 'invalid_policy');
  const id = expectString(doc.id, '$.id', 'invalid_policy');
  if (doc.version !== 1) fail('invalid_policy', '$.version', 'debe ser 1');
  const defaultEffect: Effect = doc.default === undefined
    ? 'deny'
    : expectEnum(doc.default, EFFECTS, '$.default', 'invalid_policy');
  if (!Array.isArray(doc.rules)) fail('invalid_policy', '$.rules', 'se esperaba un arreglo de reglas');
  const seen = new Set<string>();
  const rules = doc.rules.map((raw: unknown, index: number) => compileRule(raw, index, `$.rules[${index}]`, seen));
  rules.sort((a, b) => b.priority - a.priority || a.index - b.index);
  const budgets = doc.budgets === undefined ? [] : parseBudgetRules(doc.budgets, '$.budgets');
  return { id, defaultEffect, rules, budgets };
}

// Igual que parsePolicy, pero desde el texto JSON de la política.
export function parsePolicyJson(text: string): CompiledPolicy {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    return fail('invalid_policy', '$', `JSON inválido: ${(error as Error).message}`);
  }
  return parsePolicy(doc);
}

function explain(
  policy: CompiledPolicy,
  action: Action,
  outcome: Effect,
  winner: MatchedRule | null,
  hits: MatchedRule[],
): string {
  const target = `${action.kind} "${action.name}"`;
  if (winner === null) {
    return `Ninguna regla de "${policy.id}" coincide con ${target}; se aplica el default "${outcome}".`;
  }
  const w: MatchedRule = winner;
  const verb = outcome === 'allow' ? 'Permitido' : outcome === 'deny' ? 'Denegado' : 'Requiere aprobación';
  let text = `${verb} por la regla "${w.id}" (efecto ${w.effect}, prioridad ${w.priority}) de "${policy.id}" sobre ${target}.`;
  const rule = policy.rules.find((r) => r.id === w.id);
  if (rule?.description !== undefined) text += ` Motivo: ${rule.description}.`;
  const others = hits.filter((h) => h.id !== w.id);
  if (others.length > 0) {
    const list = others.map((h) => `"${h.id}" (${h.effect})`).join(', ');
    text += ` También coincidieron ${list}; manda la de mayor precedencia (deny > require-approval > allow).`;
  }
  return text;
}

// Evalúa una acción contra la política. Pura: no toca estado ni I/O.
export function evaluate(policy: CompiledPolicy, action: Action): Decision {
  const hits: MatchedRule[] = policy.rules
    .filter((rule) => rule.matches(action))
    .map((rule) => ({ id: rule.id, effect: rule.effect, priority: rule.priority }))
    .sort((a, b) => RANK[a.effect] - RANK[b.effect] || b.priority - a.priority);
  const winner = hits[0] ?? null;
  const outcome: Effect = winner === null ? policy.defaultEffect : winner.effect;
  return {
    outcome,
    policyId: policy.id,
    rule: winner,
    matched: hits,
    explanation: explain(policy, action, outcome, winner, hits),
  };
}
