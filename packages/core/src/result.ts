// Result<T, E>: valores de error explícitos para la capa de aplicación.
// Se usa para fallos esperados (validación, conflictos, configuración). Los bugs
// se lanzan como excepciones.

import { toCdError, type CdError } from './errors.ts';

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E = CdError> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}

export function isOk<T, E>(result: Result<T, E>): result is Ok<T> {
  return result.ok;
}

export function isErr<T, E>(result: Result<T, E>): result is Err<E> {
  return !result.ok;
}

export function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result;
}

export function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(fn(result.error));
}

export function andThen<T, U, E>(result: Result<T, E>, fn: (value: T) => Result<U, E>): Result<U, E> {
  return result.ok ? fn(result.value) : result;
}

/** Devuelve el valor o lanza el error (envuelto en CdError si no lo era). */
export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw result.error instanceof Error ? result.error : toCdError(result.error);
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

/** Ejecuta `fn` capturando excepciones como Result. */
export function tryCatch<T>(fn: () => T): Result<T, CdError> {
  try {
    return ok(fn());
  } catch (cause) {
    return err(toCdError(cause));
  }
}

/** Espera una promesa y captura el rechazo como Result. */
export async function fromPromise<T, E = CdError>(
  promise: PromiseLike<T>,
  mapError?: (cause: unknown) => E,
): Promise<Result<T, E>> {
  try {
    return ok(await promise);
  } catch (cause) {
    return err(mapError ? mapError(cause) : (toCdError(cause) as unknown as E));
  }
}

/** Primer error si hay alguno; si no, todos los valores en orden. */
export function all<T, E>(results: readonly Result<T, E>[]): Result<T[], E> {
  const values: T[] = [];
  for (const result of results) {
    if (!result.ok) return result;
    values.push(result.value);
  }
  return ok(values);
}
