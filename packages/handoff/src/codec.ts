// Serialización canónica: el mismo relevo produce siempre los mismos bytes,
// así que el diff y el sha1 son deterministas y no dependen del orden de las
// claves con que se construyó el objeto.

import { createHash } from 'node:crypto';
import { HandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import type { Handoff } from './types.ts';

function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new HandoffError('invalid_handoff', 'número no finito en el relevo');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  throw new HandoffError('invalid_handoff', `valor no serializable: ${typeof value}`);
}

export function canonicalJson(value: unknown): string {
  return canonical(value);
}

export function serializeHandoff(handoff: Handoff): string {
  return `${canonicalJson(assertHandoff(handoff))}\n`;
}

// Un error de parseo se lanza, nunca se devuelve como relevo vacío.
export function parseHandoff(text: string): Handoff {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (cause) {
    throw new HandoffError('parse', 'el archivo de relevo no es JSON válido', { cause });
  }
  return assertHandoff(value);
}

export function checksumHandoff(handoff: Handoff): string {
  return createHash('sha1').update(serializeHandoff(handoff)).digest('hex');
}
