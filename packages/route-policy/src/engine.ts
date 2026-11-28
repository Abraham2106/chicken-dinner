// Motor puro de decisión: valida la petición, compila políticas (datos o
// funciones) y decide sin tocar estado ni red. Orden de evaluación:
//   1. acceso al connector (allow-all, prefijo + labels, bloqueos, permitidos);
//   2. reglas: deny gana siempre, despuésPrioridad, después orden de decisión;
//   3. si ninguna regla coincide, se aplica el default (deny por omisión).
// Un connector sin política se deniega con motivo "no_policy".

import { fail } from './errors.ts';
import {
  compileEndpointPattern,
  compilePathGlob,
  hasAllLabels,
  matchesGlobOneOf,
  matchesOneOf,
} from './match.ts';
import {
  expectArray,
  expectBoolean,
  expectInteger,
  expectPrimitive,
  expectRecord,
  expectString,
  rejectUnknownKeys,
} from './validate.ts';
import type {
  AttributeValue,
  CompiledAccessPolicy,
  CompiledRoutePolicy,
  CompiledRule,
  Decision,
  Effect,
  MatchedRule,
  PathPredicate,
  ReasonCode,
  RouteMatch,
  RouteRequest,
} from './types.ts';

const REQUEST_KEYS = ['connector', 'connectionId', 'spriteName', 'labels', 'method', 'path', 'attributes'] as const;
const RULE_KEYS = ['id', 'effect', 'reason', 'priority', 'when', 'predicate'] as const;
const MATCH_KEYS = ['connector', 'connectionId', 'method', 'path', 'labels', 'attributes'] as const;
const ACCESS_KEYS = ['allowAll', 'namePrefix', 'spriteLabels', 'allowedEndpoints', 'blockedEndpoints'] as const;
const POLICY_KEYS = ['id', 'version', 'connector', 'description', 'default', 'access', 'rules'] as const;
const RANK: Record<Effect, number> = { deny: 0, allow: 1 };

const EMPTY_ACCESS: CompiledAccessPolicy = {
  allowAll: false,
  namePrefix: null,
  spriteLabels: [],
  allowedEndpoints: [],
  blockedEndpoints: [],
};

function parseStringList(raw: unknown, path: string, code: 'invalid_policy' | 'invalid_request'): string[] {
  return expectArray(raw, path, code).map((item, index) =>
    expectString(item, `${path}[${index}]`, code, { nonEmpty: true }));
}

function parseAttributes(raw: unknown, path: string, code: 'invalid_policy' | 'invalid_request'): Record<string, AttributeValue> {
  const record = expectRecord(raw, path, code);
  const attributes: Record<string, AttributeValue> = Object.create(null) as Record<string, AttributeValue>;
  for (const [key, value] of Object.entries(record)) {
    attributes[key] = expectPrimitive(value, `${path}.${key}`, code);
  }
  return attributes;
}

// Valida y normaliza una petición que viene de JSON, de query string o de
// cabeceras HTTP. Los campos desconocidos se rechazan: no se ignoran datos de
// política sin avisar.
export function parseRequest(input: unknown): RouteRequest {
  const record = expectRecord(input, '$', 'invalid_request');
  rejectUnknownKeys(record, REQUEST_KEYS, '$', 'invalid_request');
  const connector = expectString(record.connector, '$.connector', 'invalid_request', { nonEmpty: true });
  const connectionId = record.connectionId === undefined || record.connectionId === null
    ? null
    : expectString(record.connectionId, '$.connectionId', 'invalid_request', { nonEmpty: true });
  const spriteName = expectString(record.spriteName, '$.spriteName', 'invalid_request', { nonEmpty: true });
  const labels = record.labels === undefined ? [] : parseStringList(record.labels, '$.labels', 'invalid_request');
  const method = expectString(record.method ?? 'GET', '$.method', 'invalid_request', { nonEmpty: true }).toUpperCase();
  if (!/^[A-Z]+$/.test(method)) fail('invalid_request', '$.method', 'método HTTP inválido');
  const path = expectString(record.path, '$.path', 'invalid_request', { nonEmpty: true });
  if (!path.startsWith('/')) fail('invalid_request', '$.path', 'debe empezar por "/"');
  const attributes = record.attributes === undefined
    ? {}
    : parseAttributes(record.attributes, '$.attributes', 'invalid_request');
  return {
    connector,
    connectionId,
    spriteName,
    labels: Object.freeze([...labels]),
    method,
    path,
    attributes: Object.freeze(attributes),
  };
}

function compileStringMatcher(raw: unknown, path: string, upper = false): string | readonly string[] {
  const normalize = (value: unknown, at: string): string => {
    const text = expectString(value, at, 'invalid_policy', { nonEmpty: true });
    return upper ? text.toUpperCase() : text;
  };
  if (typeof raw === 'string') return normalize(raw, path);
  return expectArray(raw, path).map((item, index) => normalize(item, `${path}[${index}]`));
}

function compileMatch(raw: unknown, path: string): (request: RouteRequest) => boolean {
  const record = expectRecord(raw, path);
  rejectUnknownKeys(record, MATCH_KEYS, path);
  const tests: Array<(request: RouteRequest) => boolean> = [];

  if (record.connector !== undefined) {
    const matcher = compileStringMatcher(record.connector, `${path}.connector`);
    tests.push((request) => matchesOneOf(request.connector, matcher));
  }
  if (record.connectionId !== undefined) {
    const matcher = compileStringMatcher(record.connectionId, `${path}.connectionId`);
    tests.push((request) => matchesOneOf(request.connectionId, matcher));
  }
  if (record.method !== undefined) {
    const matcher = compileStringMatcher(record.method, `${path}.method`, true);
    tests.push((request) => matchesOneOf(request.method, matcher));
  }
  if (record.path !== undefined) {
    const matcher = compileStringMatcher(record.path, `${path}.path`);
    tests.push((request) => matchesGlobOneOf(request.path, matcher));
  }
  if (record.labels !== undefined) {
    const labels = parseStringList(record.labels, `${path}.labels`, 'invalid_policy');
    tests.push((request) => hasAllLabels(labels, request.labels));
  }
  if (record.attributes !== undefined) {
    const expected = parseAttributes(record.attributes, `${path}.attributes`, 'invalid_policy');
    for (const [key, value] of Object.entries(expected)) {
      tests.push((request) => request.attributes[key] === value);
    }
  }

  return (request) => tests.every((test) => test(request));
}

function compileAccess(raw: unknown): CompiledAccessPolicy {
  const record = expectRecord(raw, '$.access');
  rejectUnknownKeys(record, ACCESS_KEYS, '$.access');
  const allowAll = record.allowAll === undefined ? false : expectBoolean(record.allowAll, '$.access.allowAll');
  const namePrefix = record.namePrefix === undefined
    ? null
    : expectString(record.namePrefix, '$.access.namePrefix', 'invalid_policy', { nonEmpty: true });
  const spriteLabels = record.spriteLabels === undefined
    ? []
    : parseStringList(record.spriteLabels, '$.access.spriteLabels', 'invalid_policy');
  const patterns = (key: 'allowedEndpoints' | 'blockedEndpoints'): readonly PathPredicate[] => {
    const rawList = record[key];
    if (rawList === undefined) return [];
    return expectArray(rawList, `$.access.${key}`).map((item, index) => {
      const pattern = expectString(item, `$.access.${key}[${index}]`, 'invalid_policy', { nonEmpty: true });
      return compileEndpointPattern(pattern, `$.access.${key}[${index}]`);
    });
  };
  return Object.freeze({
    allowAll,
    namePrefix,
    spriteLabels: Object.freeze([...spriteLabels]),
    allowedEndpoints: Object.freeze(patterns('allowedEndpoints')),
    blockedEndpoints: Object.freeze(patterns('blockedEndpoints')),
  });
}

function compileRule(raw: unknown, index: number, seen: Set<string>): CompiledRule {
  const path = `$.rules[${index}]`;
  const record = expectRecord(raw, path);
  rejectUnknownKeys(record, RULE_KEYS, path);
  const id = expectString(record.id, `${path}.id`, 'invalid_policy', { nonEmpty: true });
  if (seen.has(id)) fail('invalid_policy', `${path}.id`, `id de regla duplicado "${id}"`);
  seen.add(id);
  const effect: Effect = record.effect === 'allow' || record.effect === 'deny'
    ? record.effect
    : fail('invalid_policy', `${path}.effect`, 'efecto debe ser "allow" o "deny"');
  const reason = record.reason === undefined
    ? null
    : expectString(record.reason, `${path}.reason`, 'invalid_policy', { nonEmpty: true });
  const priority = record.priority === undefined
    ? 0
    : expectInteger(record.priority, `${path}.priority`);
  const when = record.when === undefined ? null : compileMatch(record.when, `${path}.when`);
  const predicate = record.predicate === undefined
    ? null
    : typeof record.predicate === 'function'
      ? record.predicate as (request: RouteRequest) => boolean
      : fail('invalid_policy', `${path}.predicate`, 'se esperaba una función');
  return Object.freeze({
    id,
    effect,
    priority,
    reason,
    index,
    matches: (request: RouteRequest): boolean =>
      (when === null || when(request)) && (predicate === null || predicate(request)),
  });
}

// Acepta documentos JSON y documentos "como código" (reglas con predicate).
export function compilePolicy(input: unknown): CompiledRoutePolicy {
  const doc = expectRecord(input, '$');
  rejectUnknownKeys(doc, POLICY_KEYS, '$');
  const id = expectString(doc.id, '$.id', 'invalid_policy', { nonEmpty: true });
  if (doc.version !== 1) fail('invalid_policy', '$.version', 'debe ser 1');
  const connector = expectString(doc.connector, '$.connector', 'invalid_policy', { nonEmpty: true });
  const description = doc.description === undefined
    ? null
    : expectString(doc.description, '$.description');
  const defaultEffect: Effect = doc.default === undefined
    ? 'deny'
    : doc.default === 'allow' || doc.default === 'deny'
      ? doc.default
      : fail('invalid_policy', '$.default', 'debe ser "allow" o "deny"');
  const access = doc.access === undefined ? EMPTY_ACCESS : compileAccess(doc.access);
  const rawRules = expectArray(doc.rules, '$.rules');
  const seen = new Set<string>();
  const rules = rawRules
    .map((raw, index) => compileRule(raw, index, seen))
    .sort((a, b) => RANK[a.effect] - RANK[b.effect] || b.priority - a.priority || a.index - b.index);
  return Object.freeze({
    id,
    connector,
    version: 1 as const,
    description,
    defaultEffect,
    access,
    rules: Object.freeze([...rules]),
  });
}

function accessFailure(policy: CompiledRoutePolicy, request: RouteRequest): { code: ReasonCode; reason: string } | null {
  const access = policy.access;
  if (access.allowAll) return null;
  if (access.namePrefix !== null && !request.spriteName.startsWith(access.namePrefix)) {
    return {
      code: 'sprite_not_authorized',
      reason: `El sprite "${request.spriteName}" no tiene el prefijo "${access.namePrefix}" exigido por "${policy.connector}".`,
    };
  }
  if (!hasAllLabels(access.spriteLabels, request.labels)) {
    return {
      code: 'sprite_not_authorized',
      reason: `Al sprite "${request.spriteName}" le faltan labels exigidos por "${policy.connector}".`,
    };
  }
  // Los bloqueos se comprueban antes que los permitidos (block rules win).
  if (access.blockedEndpoints.some((matches) => matches(request.path))) {
    return {
      code: 'endpoint_blocked',
      reason: `El endpoint "${request.path}" está bloqueado por la política "${policy.id}".`,
    };
  }
  if (access.allowedEndpoints.length > 0 && !access.allowedEndpoints.some((matches) => matches(request.path))) {
    return {
      code: 'endpoint_not_allowed',
      reason: `El endpoint "${request.path}" no está en la lista permitida de "${policy.id}".`,
    };
  }
  return null;
}

function makeDecision(
  policyId: string | null,
  outcome: Effect,
  ruleId: string | null,
  reasonCode: ReasonCode,
  reason: string,
  matched: readonly MatchedRule[],
): Decision {
  return { outcome, policyId, ruleId, reasonCode, reason, matched };
}

// Evalúa una política ya compilada. Pura: no consulta stores ni hace I/O.
export function evaluate(policy: CompiledRoutePolicy, request: RouteRequest): Decision {
  const denied = accessFailure(policy, request);
  if (denied !== null) {
    return makeDecision(policy.id, 'deny', null, denied.code, denied.reason, []);
  }
  const hits = policy.rules.filter((rule) => rule.matches(request));
  const winner = hits[0] ?? null;
  const matched: MatchedRule[] = hits.map(({ id, effect, priority }) => ({ id, effect, priority }));
  if (winner === null) {
    const outcome = policy.defaultEffect;
    return makeDecision(
      policy.id,
      outcome,
      null,
      outcome === 'deny' ? 'default_deny' : 'default_allow',
      `Ninguna regla de "${policy.id}" coincide con ${request.method} "${request.path}"; se aplica el default "${outcome}".`,
      matched,
    );
  }
  const reason = winner.reason ?? (winner.effect === 'allow'
    ? `Permitido por la regla "${winner.id}" de "${policy.id}" sobre ${request.method} "${request.path}".`
    : `Denegado por la regla "${winner.id}" de "${policy.id}" sobre ${request.method} "${request.path}".`);
  return makeDecision(
    policy.id,
    winner.effect,
    winner.id,
    winner.effect === 'allow' ? 'rule_allow' : 'explicit_deny',
    reason,
    matched,
  );
}

// Decisión para una petición y la política de su conector. `undefined` no es
// "allow": es deny-by-default con motivo explícito.
export function decide(policy: CompiledRoutePolicy | undefined, request: RouteRequest): Decision {
  if (policy === undefined) {
    return makeDecision(
      null,
      'deny',
      null,
      'no_policy',
      `No hay política para el conector "${request.connector}"; se aplica deny por defecto.`,
      [],
    );
  }
  if (policy.connector !== request.connector) {
    return makeDecision(
      policy.id,
      'deny',
      null,
      'no_policy',
      `La política "${policy.id}" pertenece al conector "${policy.connector}", no a "${request.connector}".`,
      [],
    );
  }
  return evaluate(policy, request);
}
