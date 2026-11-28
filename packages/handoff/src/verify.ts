// Lista de chequeo determinista: ni un modelo ni un agente tiene que "juzgar"
// si el relevo está completo. Cada check es una comparación reproducible.

import { briefSafe, coreBriefLines, estimateTokens, handoffStrings, redactSecrets } from './brief.ts';
import { validateHandoff } from './schema.ts';
import { SCHEMA_VERSION, type CheckItem, type Checklist, type Handoff, type HandoffIssue } from './types.ts';

export function makeChecklist(checks: readonly CheckItem[]): Checklist {
  return { complete: checks.every((check) => check.passed), checks };
}

function check(id: string, label: string, passed: boolean, detail: string): CheckItem {
  return { id, label, passed, detail };
}

function fromIssues(issues: readonly HandoffIssue[]): Checklist {
  const detail = issues.map((item) => `${item.path || '/'}:${item.code}`).join('; ');
  return makeChecklist([check('schema', 'esquema válido', false, detail)]);
}

// ¿El relevo en disco está completo? Las listas vacías son legítimas y se
// marcan como revisadas; la bitácora y la evidencia sí son obligatorias.
export function checkCompleteness(value: unknown): Checklist {
  const result = validateHandoff(value);
  if (!result.ok) return fromIssues(result.issues);
  const h = result.handoff;
  const created = Date.parse(h.createdAt);
  const updated = Date.parse(h.updatedAt);
  const secrets = handoffStrings(h).reduce((sum, item) => sum + redactSecrets(item).redactions, 0);
  const openIds = h.pending.map((item) => item.id);
  const decisionIds = h.decisions.map((item) => item.id);
  const riskIds = h.risks.map((item) => item.id);

  return makeChecklist([
    check('schema', 'schema handoff/v1', h.schema === SCHEMA_VERSION, h.schema),
    check('identity', 'quién soy', h.identity.name.length > 0 && h.identity.role.length > 0, `${h.identity.name} / ${h.identity.role}`),
    check('objective', 'objetivo', h.objective.length > 0, `${h.objective.length} caracteres`),
    check('status', 'estado', h.status.phase.length > 0 && h.status.summary.length > 0, h.status.phase),
    check('log', 'bitácora', h.log.length > 0, `${h.log.length} entradas`),
    check('pending', 'pendientes revisados', Array.isArray(h.pending), `${h.pending.length} abiertos: ${openIds.join(', ') || 'ninguno'}`),
    check('decisions', 'decisiones revisadas', Array.isArray(h.decisions), `${h.decisions.length} registradas: ${decisionIds.join(', ') || 'ninguna'}`),
    check('risks', 'riesgos revisados', Array.isArray(h.risks), `${h.risks.length} registrados: ${riskIds.join(', ') || 'ninguno'}`),
    check('evidence', 'punteros a evidencia', h.evidence.length > 0, `${h.evidence.length} punteros`),
    check('timestamps', 'fechas coherentes', created <= updated, `${h.createdAt} .. ${h.updatedAt}`),
    check('chain', 'cadena de relevos', h.parent === null || h.parent !== h.id, h.parent ?? 'raíz'),
    check('no_secrets', 'sin secretos en claro', secrets === 0, `${secrets} valores redactables`),
  ]);
}

export interface VerifyBriefOptions {
  // Exige también la última entrada de la bitácora en el brief.
  readonly requireLastLog?: boolean;
  // Comprueba el presupuesto de tokens del texto leído.
  readonly maxTokens?: number;
}

export function verifyBrief(brief: string, handoffValue: unknown, options: VerifyBriefOptions = {}): Checklist {
  const result = validateHandoff(handoffValue);
  if (!result.ok) return fromIssues(result.issues);
  const h: Handoff = result.handoff;
  const lines = new Set(brief.split('\n'));
  const expected = coreBriefLines(h);
  const byPrefix = (prefix: string): readonly string[] => expected.filter((line) => line.startsWith(prefix));

  const missing = (prefix: string): string => {
    const wanted = byPrefix(prefix);
    const absent = wanted.filter((line) => !lines.has(line));
    return absent.length === 0
      ? `${wanted.length} líneas presentes`
      : `faltan ${absent.length}: ${absent.map((line) => line.split(' ')[0]).join(', ')}`;
  };
  const allPresent = (prefix: string): boolean => byPrefix(prefix).every((line) => lines.has(line));

  const checks: CheckItem[] = [
    check('header', 'cabecera del relevo', lines.has(expected[0] ?? ''), expected[0] ?? ''),
    check('identity', 'quién soy en el brief', allPresent('WHO '), missing('WHO ')),
    check('objective', 'objetivo en el brief', allPresent('GOAL '), missing('GOAL ')),
    check('status', 'estado en el brief', allPresent('STATE '), missing('STATE ')),
    check('pending', 'pendientes en el brief', allPresent('OPEN '), missing('OPEN ')),
    check('decisions', 'decisiones en el brief', allPresent('DEC '), missing('DEC ')),
    check('risks', 'riesgos en el brief', allPresent('RISK '), missing('RISK ')),
    check('evidence', 'punteros en el brief', allPresent('EVID '), missing('EVID ')),
    check('log_pointer', 'puntero a la bitácora', allPresent('FULL '), missing('FULL ')),
  ];

  const redactions = handoffStrings(h).reduce((sum, item) => sum + redactSecrets(item).redactions, 0);
  if (redactions > 0) {
    const notice = expected.find((line) => line.startsWith('REDACTED '));
    checks.push(check('redaction_notice', 'aviso de redacción', notice !== undefined && lines.has(notice), notice ?? 'sin aviso'));
  }
  checks.push(check('no_secrets', 'brief sin secretos en claro', redactSecrets(brief).redactions === 0, 'patrones de credenciales'));

  if (options.requireLastLog === true) {
    const last = h.log[h.log.length - 1];
    const wanted = last === undefined ? '' : `LAST ${last.at} ${briefSafe(last.text)}`;
    checks.push(check('last_log', 'última entrada de bitácora', wanted !== '' && lines.has(wanted), wanted === '' ? 'sin entradas' : 'presente/ausente'));
  }
  if (options.maxTokens !== undefined) {
    const tokens = estimateTokens(brief);
    checks.push(check('budget', 'presupuesto de tokens', tokens <= options.maxTokens, `${tokens}/${options.maxTokens}`));
  }
  return makeChecklist(checks);
}
