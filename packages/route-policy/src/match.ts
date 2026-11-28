// Compiladores de patrones de ruta. Dos sabores distintos, porque la
// documentación de connectors de Sprites usa dos formatos:
//   - endpoints permitidos/bloqueados: path exacto o prefijo con * al final;
//   - reglas "when.path": globs con * (un segmento) y ** (varios segmentos).
// Docs oficiales: https://docs.fly.io/sprites/concepts/connectors.md

import { fail } from './errors.ts';
import type { PathPredicate } from './types.ts';

// Patrón de endpoint de un connector: "/repos/acme/issues", "/repos/*", "/*".
export function compileEndpointPattern(pattern: string, path = '$.access'): PathPredicate {
  if (typeof pattern !== 'string' || !pattern.startsWith('/') || pattern.length === 0) {
    fail('invalid_policy', path, 'el patrón debe empezar por "/" y no estar vacío');
  }
  const stars = pattern.split('*').length - 1;
  if (stars > 1 || (stars === 1 && !pattern.endsWith('*'))) {
    fail('invalid_policy', path, 'solo se admite un "*" al final del patrón');
  }
  if (stars === 0) return (candidate) => candidate === pattern;
  const prefix = pattern.slice(0, -1);
  return (candidate) => candidate.startsWith(prefix);
}

// Glob de una regla: * no crute "/", ** cruza cualquier carácter, ? un carácter.
export function compilePathGlob(pattern: string, path = '$.rules'): PathPredicate {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    fail('invalid_policy', path, 'el glob debe ser una cadena no vacía');
  }
  let source = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? '';
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        source += '.*';
        i++;
      } else {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  source += '$';
  const regex = new RegExp(source);
  return (candidate) => regex.test(candidate);
}

// Coincidencia exacta para campos como connector, method y connectionId.
export function matchesOneOf(value: string | null, matcher: string | readonly string[]): boolean {
  if (typeof matcher === 'string') return value === matcher;
  return matcher.some((candidate) => candidate === value);
}

export function matchesGlobOneOf(value: string, matcher: string | readonly string[]): boolean {
  const patterns = typeof matcher === 'string' ? [matcher] : matcher;
  return patterns.some((pattern) => compilePathGlob(pattern)(value));
}

export function hasAllLabels(required: readonly string[], actual: readonly string[]): boolean {
  return required.every((label) => actual.includes(label));
}
