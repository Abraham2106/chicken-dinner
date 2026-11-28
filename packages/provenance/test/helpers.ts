import { makeCard } from '../src/testing.ts';
import type { Claim, ClaimContext } from '../src/types.ts';

export function makeClaim(overrides: Partial<Claim> = {}): Claim {
  const context: ClaimContext = {
    semantics: { meaning: 'política de conservación de datos', task: 'resumir la documentación' },
    authority: { level: 5, basis: 'documentación oficial' },
    policy: { effect: 'allow', rule: 'uso interno' },
    freshness: { asOf: '2026-11-27T10:00:00Z', supersedes: [] },
    provenance: makeCard(),
  };
  return {
    id: 'claim-1',
    subject: 'política de datos',
    statement: 'Los datos se conservan 30 días.',
    context,
    ...overrides,
  };
}

export interface ClaimOptions {
  readonly id?: string;
  readonly subject?: string;
  readonly statement?: string;
  readonly asOf?: string;
  readonly level?: number;
}

export function makeClaimWith(options: ClaimOptions = {}): Claim {
  const base = makeClaim();
  return {
    ...base,
    id: options.id ?? base.id,
    subject: options.subject ?? base.subject,
    statement: options.statement ?? base.statement,
    context: {
      ...base.context,
      authority: { ...base.context.authority, level: options.level ?? base.context.authority.level },
      freshness: { ...base.context.freshness, asOf: options.asOf ?? base.context.freshness.asOf },
    },
  };
}
