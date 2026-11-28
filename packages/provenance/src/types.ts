// Contrato público de provenance: tarjeta de procedencia y las cinco partes del
// contexto de una afirmación. Fuentes oficiales leídas:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/
// https://docs.fly.io/sprites/concepts/connectors
// Sin llaves ni tokens en código o logs; un error de API nunca es "no" ni lista
// vacía: aquí ningún campo se rellena con un valor por omisión falso.

export const SHA1_PATTERN = /^[0-9a-f]{40}$/;

export const CONTEXT_PARTS = ['semantics', 'authority', 'policy', 'freshness', 'provenance'] as const;
export type ContextPart = (typeof CONTEXT_PARTS)[number];

export interface SourceRef {
  readonly id: string;
  readonly sha1: string;
  readonly location: string;
}

export interface ToolRun {
  readonly runId: string;
  readonly tool: string;
  readonly model: string;
  readonly provider: string;
}

export interface SpriteUsage {
  readonly sprite: string;
  readonly permission: string;
}

export interface ProvenanceCard {
  readonly source: SourceRef;
  readonly toolRun: ToolRun;
  readonly sprite: SpriteUsage;
  readonly observedAt: string;
}

export interface SemanticsPart {
  readonly meaning: string;
  readonly task: string;
}

export interface AuthorityPart {
  readonly level: number;
  readonly basis: string;
}

export type PolicyEffect = 'allow' | 'deny' | 'require_approval';

export interface PolicyPart {
  readonly effect: PolicyEffect;
  readonly rule: string;
}

export interface FreshnessPart {
  readonly asOf: string;
  readonly supersedes: readonly string[];
}

export interface ClaimContext {
  readonly semantics: SemanticsPart;
  readonly authority: AuthorityPart;
  readonly policy: PolicyPart;
  readonly freshness: FreshnessPart;
  readonly provenance: ProvenanceCard;
}

export interface Claim {
  readonly id: string;
  readonly subject: string;
  readonly statement: string;
  readonly context: ClaimContext;
}
