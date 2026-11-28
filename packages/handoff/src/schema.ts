// Validación estricta del relevo. Recopila todos los problemas en orden fijo:
// nunca devuelve "no hay relevo" ni una lista vacía cuando la entrada está rota.

import { HandoffError } from './errors.ts';
import {
  ID_PATTERN,
  ISO_TIMESTAMP_PATTERN,
  LIMITS,
  PRIORITIES,
  SCHEMA_VERSION,
  SEVERITIES,
  type Handoff,
  type HandoffIssue,
  type ValidationResult,
} from './types.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function add(issues: HandoffIssue[], path: string, code: string, message: string): void {
  issues.push({ path, code, message });
}

function text(
  issues: HandoffIssue[],
  path: string,
  value: unknown,
  max: number,
): void {
  if (typeof value !== 'string') {
    add(issues, path, 'type', 'debe ser texto');
  } else if (value.length === 0) {
    add(issues, path, 'empty', 'no puede estar vacío');
  } else if (value.length > max) {
    add(issues, path, 'too_long', `excede ${max} caracteres`);
  } else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    add(issues, path, 'control_char', 'contiene caracteres de control');
  }
}

function optionalText(
  issues: HandoffIssue[],
  path: string,
  value: unknown,
  max: number,
  pattern?: RegExp,
): void {
  if (value === undefined) return;
  if (typeof value !== 'string') {
    add(issues, path, 'type', 'debe ser texto');
    return;
  }
  if (value.length === 0) {
    add(issues, path, 'empty', 'no puede estar vacío');
    return;
  }
  if (value.length > max) {
    add(issues, path, 'too_long', `excede ${max} caracteres`);
    return;
  }
  if (pattern !== undefined && !pattern.test(value)) {
    add(issues, path, 'pattern', 'no tiene el formato esperado');
  }
}

function id(issues: HandoffIssue[], path: string, value: unknown): void {
  if (typeof value !== 'string') {
    add(issues, path, 'type', 'debe ser texto');
  } else if (!ID_PATTERN.test(value)) {
    add(issues, path, 'pattern', `debe coincidir con ${String(ID_PATTERN)}`);
  }
}

function timestamp(issues: HandoffIssue[], path: string, value: unknown): number | null {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_PATTERN.test(value)) {
    add(issues, path, 'pattern', 'debe ser ISO 8601 UTC');
    return null;
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    add(issues, path, 'pattern', 'fecha no válida');
    return null;
  }
  return ms;
}

function arrayOf(
  issues: HandoffIssue[],
  path: string,
  value: unknown,
  max: number,
): unknown[] | null {
  if (!Array.isArray(value)) {
    add(issues, path, 'type', 'debe ser una lista');
    return null;
  }
  if (value.length > max) add(issues, path, 'too_long', `excede ${max} elementos`);
  return value;
}

function validateLog(issues: HandoffIssue[], value: unknown): void {
  const rows = arrayOf(issues, 'log', value, LIMITS.maxLogEntries);
  if (rows === null) return;
  rows.forEach((row, i) => {
    const at = `log[${i}]`;
    if (!isRecord(row)) return add(issues, at, 'type', 'debe ser un objeto');
    timestamp(issues, `${at}.at`, row['at']);
    text(issues, `${at}.text`, row['text'], LIMITS.maxTextChars);
  });
}

function validatePending(issues: HandoffIssue[], value: unknown): void {
  const rows = arrayOf(issues, 'pending', value, LIMITS.maxPending);
  if (rows === null) return;
  rows.forEach((row, i) => {
    const at = `pending[${i}]`;
    if (!isRecord(row)) return add(issues, at, 'type', 'debe ser un objeto');
    id(issues, `${at}.id`, row['id']);
    text(issues, `${at}.text`, row['text'], LIMITS.maxTextChars);
    if (typeof row['priority'] !== 'string' || !PRIORITIES.includes(row['priority'] as (typeof PRIORITIES)[number])) {
      add(issues, `${at}.priority`, 'enum', `debe ser uno de ${PRIORITIES.join(', ')}`);
    }
    optionalText(issues, `${at}.owner`, row['owner'], LIMITS.maxNameChars);
  });
}

function validateDecisions(issues: HandoffIssue[], value: unknown): void {
  const rows = arrayOf(issues, 'decisions', value, LIMITS.maxDecisions);
  if (rows === null) return;
  rows.forEach((row, i) => {
    const at = `decisions[${i}]`;
    if (!isRecord(row)) return add(issues, at, 'type', 'debe ser un objeto');
    id(issues, `${at}.id`, row['id']);
    text(issues, `${at}.text`, row['text'], LIMITS.maxTextChars);
    timestamp(issues, `${at}.at`, row['at']);
    optionalText(issues, `${at}.rationale`, row['rationale'], LIMITS.maxTextChars);
  });
}

function validateRisks(issues: HandoffIssue[], value: unknown): void {
  const rows = arrayOf(issues, 'risks', value, LIMITS.maxRisks);
  if (rows === null) return;
  rows.forEach((row, i) => {
    const at = `risks[${i}]`;
    if (!isRecord(row)) return add(issues, at, 'type', 'debe ser un objeto');
    id(issues, `${at}.id`, row['id']);
    text(issues, `${at}.text`, row['text'], LIMITS.maxTextChars);
    if (typeof row['severity'] !== 'string' || !SEVERITIES.includes(row['severity'] as (typeof SEVERITIES)[number])) {
      add(issues, `${at}.severity`, 'enum', `debe ser uno de ${SEVERITIES.join(', ')}`);
    }
    optionalText(issues, `${at}.mitigation`, row['mitigation'], LIMITS.maxTextChars);
  });
}

function validateEvidence(issues: HandoffIssue[], value: unknown): void {
  const rows = arrayOf(issues, 'evidence', value, LIMITS.maxEvidence);
  if (rows === null) return;
  rows.forEach((row, i) => {
    const at = `evidence[${i}]`;
    if (!isRecord(row)) return add(issues, at, 'type', 'debe ser un objeto');
    text(issues, `${at}.path`, row['path'], LIMITS.maxPathChars);
    optionalText(issues, `${at}.note`, row['note'], LIMITS.maxTextChars);
    optionalText(issues, `${at}.sha1`, row['sha1'], LIMITS.maxSha1Chars, /^[0-9a-f]{40}$/);
  });
}

// Valida la forma completa. `issues` está vacío si y solo si el valor es un Handoff.
export function validateHandoff(value: unknown): ValidationResult {
  const issues: HandoffIssue[] = [];
  if (!isRecord(value)) {
    add(issues, '', 'type', 'el relevo debe ser un objeto');
    return { ok: false, issues };
  }
  if (value['schema'] !== SCHEMA_VERSION) add(issues, 'schema', 'pattern', `debe ser ${SCHEMA_VERSION}`);
  id(issues, 'id', value['id']);
  if (value['parent'] !== null) id(issues, 'parent', value['parent']);

  if (!isRecord(value['identity'])) {
    add(issues, 'identity', 'type', 'debe ser un objeto');
  } else {
    text(issues, 'identity.name', value['identity']['name'], LIMITS.maxNameChars);
    text(issues, 'identity.role', value['identity']['role'], LIMITS.maxRoleChars);
    optionalText(issues, 'identity.model', value['identity']['model'], LIMITS.maxModelChars);
  }

  text(issues, 'objective', value['objective'], LIMITS.maxObjectiveChars);

  if (!isRecord(value['status'])) {
    add(issues, 'status', 'type', 'debe ser un objeto');
  } else {
    text(issues, 'status.phase', value['status']['phase'], LIMITS.maxPhaseChars);
    text(issues, 'status.summary', value['status']['summary'], LIMITS.maxSummaryChars);
  }

  validateLog(issues, value['log']);
  validatePending(issues, value['pending']);
  validateDecisions(issues, value['decisions']);
  validateRisks(issues, value['risks']);
  validateEvidence(issues, value['evidence']);

  const created = timestamp(issues, 'createdAt', value['createdAt']);
  const updated = timestamp(issues, 'updatedAt', value['updatedAt']);
  if (created !== null && updated !== null && created > updated) {
    add(issues, 'updatedAt', 'order', 'no puede ser anterior a createdAt');
  }

  return issues.length === 0
    ? { ok: true, handoff: value as unknown as Handoff }
    : { ok: false, issues };
}

// Lanza un único error con las rutas de todos los problemas. Los mensajes no
// incluyen valores, solo la ruta y el código, para no filtrar secretos en logs.
export function assertHandoff(value: unknown): Handoff {
  const result = validateHandoff(value);
  if (result.ok) return result.handoff;
  const detail = result.issues.map((item) => `${item.path || '/'}:${item.code}`).join('; ');
  throw new HandoffError('invalid_handoff', `relevo inválido (${detail})`);
}
