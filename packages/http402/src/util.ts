// Parseo compartido por los dos formatos de desafío. Ningún valor secreto
// (cabeceras de autorización o firmas) pasa por estos helpers.

import { Http402Error } from './errors.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(source: Record<string, unknown>, key: string, where: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Http402Error('invalid_challenge', `${key} ausente o vacío en ${where}`);
  }
  return value;
}

export function optionalString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return value;
}

export function hostOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

export function decodeBase64Json(value: string): unknown {
  let json: string;
  try {
    json = Buffer.from(value.replace(/\s+/g, ''), 'base64').toString('utf8');
  } catch (cause) {
    throw new Http402Error('invalid_challenge', 'base64 no válido en el desafío', { cause });
  }
  try {
    return JSON.parse(json);
  } catch (cause) {
    throw new Http402Error('invalid_challenge', 'JSON no válido en el desafío', { cause });
  }
}

export function tryBase64Json(value: string): unknown | null {
  const clean = value.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(clean)) return null;
  try {
    return decodeBase64Json(clean);
  } catch {
    return null;
  }
}
