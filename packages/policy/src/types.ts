// Tipos compartidos de @chicken-dinner/policy: acciones tipadas, sujetos, costos,
// efectos y decisiones, más el error tipado del paquete. Sin I/O.

export const ACTION_KINDS = [
  'llm.call',
  'tool.invoke',
  'net.fetch',
  'machine.exec',
  'machine.create',
  'file.write',
  'payment.spend',
] as const;

export type ActionKind = (typeof ACTION_KINDS)[number];

export const SUBJECT_KEYS = ['user', 'agent', 'tool', 'run'] as const;
export type SubjectKey = (typeof SUBJECT_KEYS)[number];

export type AttributeValue = string | number | boolean;

// Quién actúa. Los presupuestos llevan contabilidad por usuario, agente, tool y corrida.
export type Subject = Partial<Record<SubjectKey, string>>;

// Costo (estimado antes de la llamada o real después). Todo campo es no negativo.
export interface Cost {
  calls?: number;
  tokens?: number;
  usd?: number;
}

export interface Action {
  kind: ActionKind;
  // Modelo, tool, URL, comando, tipo de máquina, ruta, beneficiario o monto según el kind.
  name: string;
  subject: Subject;
  attributes: Record<string, AttributeValue>;
  estimate?: Cost;
}

export const EFFECTS = ['allow', 'deny', 'require-approval'] as const;
export type Effect = (typeof EFFECTS)[number];

// Resultado final de govern(): la acción pasa o no.
export type Outcome = 'allow' | 'deny';

export interface MatchedRule {
  id: string;
  effect: Effect;
  priority: number;
}

export interface Decision {
  // Efecto resultante del motor de reglas (antes de red, aprobación y presupuesto).
  outcome: Effect;
  policyId: string;
  // Regla que determinó el resultado; null cuando aplica el default.
  rule: MatchedRule | null;
  // Todas las reglas que coincidieron, en orden de precedencia.
  matched: MatchedRule[];
  explanation: string;
}

export type PolicyErrorCode = 'invalid_policy' | 'invalid_action' | 'invalid_budget';

export class PolicyError extends Error {
  readonly code: PolicyErrorCode;
  readonly path: string;

  constructor(code: PolicyErrorCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'PolicyError';
    this.code = code;
    this.path = path;
  }
}
