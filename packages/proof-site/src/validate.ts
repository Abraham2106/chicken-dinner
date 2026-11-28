// Validación estricta de FACTS.json. Toda entrada entra como `unknown`: se
// comprueban tipos, claves exactas, enumeraciones, fechas, unicidad y la
// coherencia entre estado y evidencia. Nunca se usa `any`.

import { fail } from './errors.ts';
import { EVIDENCE_KINDS, FACT_STATUSES, JUDGE_BUDGET_IDS } from './types.ts';
import type {
  Evidence,
  FactsDocument,
  Fact,
  FactStatus,
  Failure,
  JudgeBudget,
} from './types.ts';

export type JsonRecord = Record<string, unknown>;

const ROOT_KEYS = ['schema', 'project', 'asOf', 'facts', 'limitations'] as const;
const FACT_KEYS = ['id', 'claim', 'status', 'budgets', 'evidence', 'failure'] as const;
const EVIDENCE_KEYS = ['kind', 'ref', 'detail', 'observedAt'] as const;
const FAILURE_KEYS = ['expected', 'observed', 'reason'] as const;

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
// Fechas ISO 8601 en UTC: el sufijo Z hace que la salida sea reproducible.
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function assertKeys(
  value: unknown,
  path: string,
  allowed: readonly string[],
  code: 'invalid_facts' | 'invalid_option' = 'invalid_facts',
): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(code, `${path}: se esperaba un objeto JSON`, { path });
  }
  const prototype = Object.getPrototypeOf(value as object);
  if (prototype !== Object.prototype && prototype !== null) {
    fail(code, `${path}: se esperaba un objeto JSON plano`, { path });
  }
  const record = value as JsonRecord;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      fail(code, `${path}.${key}: clave desconocida; permitidas: ${allowed.join(', ')}`, { path: `${path}.${key}` });
    }
  }
  return record;
}

function requireString(value: unknown, path: string, maxLength: number): string {
  if (typeof value !== 'string') fail('invalid_facts', `${path}: se esperaba una cadena`, { path });
  if (value.trim().length === 0) fail('invalid_facts', `${path}: no puede estar vacío`, { path });
  if (value.length > maxLength) {
    fail('invalid_facts', `${path}: supera ${maxLength} caracteres`, { path });
  }
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 32 && character !== '\n' && character !== '\t') {
      fail('invalid_facts', `${path}: contiene un carácter de control`, { path });
    }
  }
  return value;
}

function requireArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail('invalid_facts', `${path}: se esperaba un arreglo`, { path });
  return value as readonly unknown[];
}

function requireOneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  const text = requireString(value, path, 64);
  if (!(allowed as readonly string[]).includes(text)) {
    fail('invalid_facts', `${path}: valor "${text}" no permitido; permitidos: ${allowed.join(', ')}`, { path });
  }
  return text as T;
}

function requireIsoUtc(value: unknown, path: string): string {
  const text = requireString(value, path, 32);
  if (!ISO_UTC_PATTERN.test(text)) {
    fail('invalid_facts', `${path}: se esperaba una fecha ISO 8601 en UTC con Z`, { path });
  }
  const milliseconds = Date.parse(text);
  if (!Number.isFinite(milliseconds)) fail('invalid_facts', `${path}: fecha no válida`, { path });
  const canonical = new Date(milliseconds).toISOString();
  if (!canonical.startsWith(text.slice(0, 19))) {
    fail('invalid_facts', `${path}: fecha imposible (por ejemplo, 30 de febrero)`, { path });
  }
  return canonical;
}

function parseEvidence(value: unknown, path: string): Evidence {
  const record = assertKeys(value, path, EVIDENCE_KEYS);
  const kind = requireOneOf(record.kind, `${path}.kind`, EVIDENCE_KINDS);
  return {
    kind,
    ref: requireString(record.ref, `${path}.ref`, 500),
    detail: requireString(record.detail, `${path}.detail`, 1000),
    observedAt: requireIsoUtc(record.observedAt, `${path}.observedAt`),
  };
}

function parseFailure(value: unknown, path: string): Failure {
  const record = assertKeys(value, path, FAILURE_KEYS);
  return {
    expected: requireString(record.expected, `${path}.expected`, 1000),
    observed: requireString(record.observed, `${path}.observed`, 1000),
    reason: requireString(record.reason, `${path}.reason`, 1000),
  };
}

function parseFact(value: unknown, path: string): Fact {
  const record = assertKeys(value, path, FACT_KEYS);
  const id = requireString(record.id, `${path}.id`, 80);
  if (!ID_PATTERN.test(id)) {
    fail('invalid_facts', `${path}.id: se esperaba un identificador en minúsculas con guiones`, { path: `${path}.id` });
  }
  const claim = requireString(record.claim, `${path}.claim`, 1000);
  const status = requireOneOf<FactStatus>(record.status, `${path}.status`, FACT_STATUSES);

  const rawBudgets = requireArray(record.budgets, `${path}.budgets`);
  if (rawBudgets.length === 0) {
    fail('invalid_facts', `${path}.budgets: al menos un presupuesto de juez`, { path: `${path}.budgets` });
  }
  const seenBudgets = new Set<JudgeBudget>();
  for (const [index, rawBudget] of rawBudgets.entries()) {
    const budget = requireOneOf(rawBudget, `${path}.budgets[${index}]`, JUDGE_BUDGET_IDS);
    if (seenBudgets.has(budget)) {
      fail('invalid_facts', `${path}.budgets[${index}]: presupuesto repetido "${budget}"`, {
        path: `${path}.budgets[${index}]`,
      });
    }
    seenBudgets.add(budget);
  }
  // Orden canónico: el mismo FACTS.json produce siempre el mismo sitio,
  // independientemente del orden en que se escribieron sus presupuestos.
  const budgets = JUDGE_BUDGET_IDS.filter((budget) => seenBudgets.has(budget));

  const rawEvidence = requireArray(record.evidence, `${path}.evidence`);
  if (rawEvidence.length === 0 && status !== 'pendiente') {
    fail('invalid_facts', `${path}.evidence: un hecho "${status}" necesita evidencia real`, {
      path: `${path}.evidence`,
    });
  }
  const evidence = rawEvidence.map((item, index) => parseEvidence(item, `${path}.evidence[${index}]`));

  let failure: Failure | undefined;
  if (status === 'fallido') {
    if (!Object.hasOwn(record, 'failure')) {
      fail('invalid_facts', `${path}.failure: un hecho fallido debe explicar esperado, observado y motivo`, {
        path: `${path}.failure`,
      });
    }
    failure = parseFailure(record.failure, `${path}.failure`);
  } else if (Object.hasOwn(record, 'failure')) {
    fail('invalid_facts', `${path}.failure: solo un hecho fallido puede tener fallo`, { path: `${path}.failure` });
  }

  return { id, claim, status, budgets, evidence, ...(failure === undefined ? {} : { failure }) };
}

export function parseFacts(value: unknown): FactsDocument {
  const root = assertKeys(value, '$', ROOT_KEYS);
  if (root.schema !== 1) fail('invalid_facts', '$.schema: se esperaba el literal 1', { path: '$.schema' });
  const project = requireString(root.project, '$.project', 200);
  const asOf = requireIsoUtc(root.asOf, '$.asOf');

  const rawFacts = requireArray(root.facts, '$.facts');
  const facts: Fact[] = [];
  const seenIds = new Set<string>();
  for (const [index, rawFact] of rawFacts.entries()) {
    const path = `$.facts[${index}]`;
    const fact = parseFact(rawFact, path);
    if (seenIds.has(fact.id)) {
      fail('invalid_facts', `${path}.id: identificador repetido "${fact.id}"`, { path: `${path}.id` });
    }
    seenIds.add(fact.id);
    facts.push(fact);
  }

  let limitations: readonly string[] = [];
  if (Object.hasOwn(root, 'limitations')) {
    limitations = requireArray(root.limitations, '$.limitations').map((item, index) =>
      requireString(item, `$.limitations[${index}]`, 500));
  }

  return { schema: 1, project, asOf, facts, limitations };
}

export function parseFactsJson(text: string): FactsDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (cause) {
    fail('invalid_facts', 'FACTS.json no contiene JSON válido', { path: '$', cause });
  }
  return parseFacts(parsed);
}
