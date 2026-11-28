// Esquema del relevo entre agentes.
//
// Fuentes conceptuales (leídas antes de escribir este módulo):
//  - https://www.completeskeptic.com/p/kv-cache-rules-everything-around
//    Diogo: el coste de un agente lo domina la relectura de su contexto (KV cache);
//    "the brief is tiny" y el ruido (50k tokens de grep) no debe entrar al contexto.
//    De ahí el límite de tokens del brief y los punteros a evidencia en vez de transcritos.
//  - Post de Ash en Latent Space (https://www.latentspace.fun/): "waking up fresh every
//    session"; continuidad construida desde archivos (SOUL/USER/MEMORY/AGENTS), notas
//    de trabajo mantenidas al día. De ahí "quién soy / estado / bitácora / decisiones".
//  - https://latentspace.fun/recent (notas de cog): "a summary written at the end is
//    almost useless; the next session needs the working notes, kept current".
//  - https://builder.aws.com/content/3LVv7v1qJ7fyd8buaDIKJYZbw9K/why-ai-coding-agents-forget-memory-handoffs-and-latent-context
//    Registro estructurado: decisiones y restricciones exactas, preguntas abiertas y
//    punteros a evidencia; lo que una suma libre pierde es irreversible.

export const SCHEMA_VERSION = 'handoff/v1' as const;

export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export const LIMITS = {
  maxIdChars: 64,
  maxNameChars: 160,
  maxRoleChars: 160,
  maxModelChars: 160,
  maxObjectiveChars: 2000,
  maxPhaseChars: 160,
  maxSummaryChars: 4000,
  maxTextChars: 4000,
  maxPathChars: 512,
  maxSha1Chars: 40,
  maxLogEntries: 500,
  maxPending: 200,
  maxDecisions: 200,
  maxRisks: 200,
  maxEvidence: 200,
  maxBriefTokens: 800,
  maxDiffLines: 512,
} as const;

export interface Identity {
  readonly name: string;
  readonly role: string;
  readonly model?: string;
}

export interface Status {
  readonly phase: string;
  readonly summary: string;
}

export interface LogEntry {
  readonly at: string;
  readonly text: string;
}

export interface PendingItem {
  readonly id: string;
  readonly text: string;
  readonly priority: Priority;
  readonly owner?: string;
}

export interface Decision {
  readonly id: string;
  readonly text: string;
  readonly at: string;
  readonly rationale?: string;
}

export interface Risk {
  readonly id: string;
  readonly text: string;
  readonly severity: Severity;
  readonly mitigation?: string;
}

export interface Evidence {
  readonly path: string;
  readonly note?: string;
  readonly sha1?: string;
}

// Las siete secciones exigidas por el formato, más la cadena de relevos.
export interface Handoff {
  readonly schema: typeof SCHEMA_VERSION;
  readonly id: string;
  readonly parent: string | null;
  readonly identity: Identity;
  readonly objective: string;
  readonly status: Status;
  readonly log: readonly LogEntry[];
  readonly pending: readonly PendingItem[];
  readonly decisions: readonly Decision[];
  readonly risks: readonly Risk[];
  readonly evidence: readonly Evidence[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

// Entrada para crear un relevo: el módulo rellena schema, id y timestamps si faltan.
export interface HandoffDraft {
  readonly id?: string;
  readonly parent?: string | null;
  readonly identity: Identity;
  readonly objective: string;
  readonly status: Status;
  readonly log?: readonly LogEntry[];
  readonly pending?: readonly PendingItem[];
  readonly decisions?: readonly Decision[];
  readonly risks?: readonly Risk[];
  readonly evidence?: readonly Evidence[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface CheckItem {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface Checklist {
  readonly complete: boolean;
  readonly checks: readonly CheckItem[];
}

export interface HandoffIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type ValidationResult =
  | { readonly ok: true; readonly handoff: Handoff }
  | { readonly ok: false; readonly issues: readonly HandoffIssue[] };

export interface BriefOptions {
  // Presupuesto determinista de tokens del brief. Por omisión LIMITS.maxBriefTokens.
  readonly maxTokens?: number;
  // Incluye la última entrada de la bitácora si cabe; el puntero al relevo completo siempre va.
  readonly includeLastLog?: boolean;
  // Permite sustituir el estimador por un tokenizador real del modelo destino.
  readonly countTokens?: (text: string) => number;
}

export interface BriefResult {
  readonly text: string;
  readonly tokens: number;
  readonly budget: number;
  readonly included: readonly string[];
}

export interface LineChange {
  readonly op: 'equal' | 'add' | 'remove';
  readonly text: string;
}

export interface SectionDelta<T> {
  readonly added: readonly T[];
  readonly removed: readonly T[];
  readonly changed: readonly Array<{ readonly id: string; readonly before: T; readonly after: T }>;
}

export interface HandoffDiff {
  readonly from: string;
  readonly to: string;
  readonly objective: readonly LineChange[];
  readonly status: readonly LineChange[];
  readonly log: readonly LogEntry[];
  readonly pending: SectionDelta<PendingItem>;
  readonly decisions: SectionDelta<Decision>;
  readonly risks: SectionDelta<Risk>;
  readonly evidence: SectionDelta<Evidence>;
  readonly identityChanged: boolean;
  readonly parentChanged: boolean;
  readonly checksumBefore: string;
  readonly checksumAfter: string;
}
