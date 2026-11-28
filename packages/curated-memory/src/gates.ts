// Puertas de evidencia: decisiones puras, sin E/S. Un rechazo ({ ok: false })
// es una decisión legítima; los fallos internos de validación lanzan error.

import { CuratedMemoryError } from './errors.ts';
import type { EntryGate, EntryInput, ExitGate, ExitInput, GateResult } from './types.ts';

export interface EvidencePolicy {
  readonly minSources?: number;
  readonly requireApprover?: boolean;
}

export interface ExitPolicy {
  readonly requireActive?: boolean;
  readonly blockOnReview?: boolean;
  readonly minSources?: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveMinSources(value: number | undefined): number {
  const min = value ?? 1;
  if (!Number.isInteger(min) || min < 0) {
    throw new CuratedMemoryError('invalid_option', 'minSources debe ser un entero mayor o igual que 0');
  }
  return min;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new CuratedMemoryError('invalid_record', `${field} debe ser texto`);
  }
  return value;
}

function requireSourceShape(value: unknown, index: number): { readonly id: string; readonly sha1: string } {
  if (!isObject(value)) {
    throw new CuratedMemoryError('invalid_record', `La fuente ${index} debe ser un objeto`);
  }
  return {
    id: requireText(value['id'], `La fuente ${index}.id`),
    sha1: requireText(value['sha1'], `La fuente ${index}.sha1`),
  };
}

export function requireEvidenceEntryGate(policy: EvidencePolicy = {}): EntryGate {
  if (!isObject(policy)) {
    throw new CuratedMemoryError('invalid_option', 'La política de entrada debe ser un objeto');
  }
  const minSources = resolveMinSources(policy.minSources as number | undefined);
  const requireApprover = (policy.requireApprover as boolean | undefined) ?? true;
  if (typeof requireApprover !== 'boolean') {
    throw new CuratedMemoryError('invalid_option', 'requireApprover debe ser booleano');
  }

  return {
    evaluate(input: EntryInput): GateResult {
      if (!isObject(input)) {
        throw new CuratedMemoryError('invalid_record', 'La entrada debe ser un objeto');
      }
      const statement = requireText(input['statement'], 'statement');
      if (statement.trim().length === 0) {
        return { ok: false, reason: 'El enunciado está vacío' };
      }

      const rawSources = input['sources'];
      if (!Array.isArray(rawSources)) {
        throw new CuratedMemoryError('invalid_record', 'sources debe ser un arreglo');
      }
      if (rawSources.length < minSources) {
        return { ok: false, reason: `Se requieren al menos ${minSources} fuentes` };
      }
      for (let i = 0; i < rawSources.length; i += 1) {
        const source = requireSourceShape(rawSources[i], i);
        if (source.id.trim().length === 0) {
          return { ok: false, reason: `La fuente ${i} tiene el id vacío` };
        }
        if (source.sha1.trim().length === 0) {
          return { ok: false, reason: `La fuente ${i} tiene el sha1 vacío` };
        }
      }

      if (requireApprover) {
        const rawApprover = input['approvedBy'];
        if (rawApprover === undefined || rawApprover === null) {
          return { ok: false, reason: 'Falta el aprobador' };
        }
        const approvedBy = requireText(rawApprover, 'approvedBy');
        if (approvedBy.trim().length === 0) {
          return { ok: false, reason: 'El aprobador está vacío' };
        }
      }
      return { ok: true };
    },
  };
}

export function requireCitationExitGate(policy: ExitPolicy = {}): ExitGate {
  if (!isObject(policy)) {
    throw new CuratedMemoryError('invalid_option', 'La política de salida debe ser un objeto');
  }
  const requireActive = (policy.requireActive as boolean | undefined) ?? true;
  const blockOnReview = (policy.blockOnReview as boolean | undefined) ?? true;
  const minSources = resolveMinSources(policy.minSources as number | undefined);
  if (typeof requireActive !== 'boolean' || typeof blockOnReview !== 'boolean') {
    throw new CuratedMemoryError('invalid_option', 'requireActive y blockOnReview deben ser booleanos');
  }

  return {
    evaluate(input: ExitInput): GateResult {
      if (!isObject(input)) {
        throw new CuratedMemoryError('invalid_record', 'La entrada debe ser un objeto');
      }
      const record = input['record'];
      if (!isObject(record)) {
        throw new CuratedMemoryError('invalid_record', 'El registro debe ser un objeto');
      }
      if (requireActive) {
        const status = requireText(record['status'], 'status');
        if (status !== 'activa') {
          return { ok: false, reason: `El registro no está activo (estado: ${status})` };
        }
      }
      if (blockOnReview && record['review'] !== undefined) {
        return { ok: false, reason: 'El registro está marcado para revisión' };
      }
      const statement = requireText(record['statement'], 'statement');
      if (statement.trim().length === 0) {
        return { ok: false, reason: 'El enunciado está vacío' };
      }

      const rawSources = record['sources'];
      if (!Array.isArray(rawSources)) {
        throw new CuratedMemoryError('invalid_record', 'sources debe ser un arreglo');
      }
      let validSources = 0;
      for (let i = 0; i < rawSources.length; i += 1) {
        const source = requireSourceShape(rawSources[i], i);
        if (source.id.trim().length > 0 && source.sha1.trim().length > 0) {
          validSources += 1;
        }
      }
      if (validSources < minSources) {
        return { ok: false, reason: `Se requieren al menos ${minSources} fuentes válidas` };
      }
      return { ok: true };
    },
  };
}

export const DEFAULT_ENTRY_GATE: EntryGate = requireEvidenceEntryGate();
export const DEFAULT_EXIT_GATE: ExitGate = requireCitationExitGate();
