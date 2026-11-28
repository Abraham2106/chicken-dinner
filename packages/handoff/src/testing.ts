// Fakes exportados como "@chicken-dinner/handoff/testing": store en memoria,
// reloj manual y una fixture válida. Ninguno toca la red ni el disco.

import { serializeHandoff } from './codec.ts';
import { HandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import { createHandoff, type HandoffStore } from './store.ts';
import type { Handoff, HandoffDraft } from './types.ts';

export interface ManualClock {
  now(): Date;
  set(iso: string): void;
  advance(ms: number): void;
}

export function createManualClock(start = '2026-11-27T00:00:00.000Z'): ManualClock {
  let current = Date.parse(start);
  if (Number.isNaN(current)) throw new HandoffError('invalid_option', 'fecha inicial inválida');
  return {
    now: () => new Date(current),
    set(iso: string): void {
      const next = Date.parse(iso);
      if (Number.isNaN(next)) throw new HandoffError('invalid_option', 'fecha inválida');
      current = next;
    },
    advance(ms: number): void {
      if (!Number.isFinite(ms)) throw new HandoffError('invalid_option', 'ms inválido');
      current += ms;
    },
  };
}

export interface MemoryHandoffStore extends HandoffStore {
  readonly data: Map<string, Handoff>;
}

export function createMemoryHandoffStore(options: { name?: string } = {}): MemoryHandoffStore {
  const data = new Map<string, Handoff>();
  return {
    name: options.name ?? 'memory',
    data,
    async read(id: string): Promise<Handoff> {
      const found = data.get(id);
      if (found === undefined) throw new HandoffError('not_found', `no existe el relevo ${id}`);
      return assertHandoff(JSON.parse(serializeHandoff(found)) as unknown);
    },
    async write(handoff: Handoff): Promise<void> {
      const value = assertHandoff(handoff);
      data.set(value.id, assertHandoff(JSON.parse(serializeHandoff(value)) as unknown));
    },
    async list(): Promise<readonly string[]> {
      return [...data.keys()].sort();
    },
  };
}

export function fixtureHandoff(overrides: Partial<HandoffDraft> = {}): Handoff {
  const base: HandoffDraft = {
    id: 'relay-001',
    parent: null,
    identity: { name: 'Agente A', role: 'investigador', model: 'modelo-x' },
    objective: 'Terminar el relevo y dejar el siguiente paso documentado',
    status: { phase: 'en curso', summary: 'Esquema listo; falta verificar el brief' },
    log: [{ at: '2026-11-27T00:00:00.000Z', text: 'empecé a revisar el esquema' }],
    pending: [{ id: 'p1', text: 'confirmar el formato con el siguiente agente', priority: 'high' }],
    decisions: [{ id: 'd1', at: '2026-11-27T00:00:00.000Z', text: 'el brief no incluye el transcrito', rationale: 'coste de caché' }],
    risks: [{ id: 'r1', text: 'pérdida de contexto entre sesiones', severity: 'high', mitigation: 'brief mínimo' }],
    evidence: [{ path: 'docs/ARCHITECTURE.md', note: 'arquitectura del repo' }],
  };
  return createHandoff({ ...base, ...overrides }, { now: () => new Date('2026-11-27T00:00:00.000Z') });
}
