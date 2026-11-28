// Lectores defensivos de campos JSON. Una respuesta inesperada es un error
// tipado (`malformed`), nunca un valor por omisión silencioso que parezca
// "no hay resultados".

import { ConnectorError, type ConnectorProvider } from './errors.ts';

export type JsonObject = Record<string, unknown>;

export function asObject(value: unknown): JsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

export function optString(object: JsonObject, key: string): string | undefined {
  const value = object[key];
  return typeof value === 'string' ? value : undefined;
}

export function optNumber(object: JsonObject, key: string): number | undefined {
  const value = object[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function optBoolean(object: JsonObject, key: string): boolean | undefined {
  const value = object[key];
  return typeof value === 'boolean' ? value : undefined;
}

export function optStringArray(object: JsonObject, key: string): string[] | undefined {
  const value = object[key];
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

export function requireString(
  object: JsonObject,
  key: string,
  context: string,
  provider: ConnectorProvider,
): string {
  const value = optString(object, key);
  if (value === undefined) {
    throw new ConnectorError('malformed', `${context}: falta el campo ${key}`, { provider });
  }
  return value;
}
