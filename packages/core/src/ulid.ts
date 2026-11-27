// ULID monotónico (https://github.com/ulid/spec): 48 bits de tiempo en ms y 80 bits
// aleatorios, codificados en Crockford base32 (26 caracteres). Dentro del mismo
// milisegundo el componente aleatorio se incrementa, así que los ids de un mismo
// generador ordenan lexicográficamente en orden de creación.

import { randomBytes } from 'node:crypto';
import { systemClock, type Clock } from './clock.ts';
import { CdError } from './errors.ts';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_MAX = 2 ** 48 - 1;
const RANDOM_BITS = 80n;
const RANDOM_MAX = (1n << RANDOM_BITS) - 1n;
const TIME_CHARS = 10;
const RANDOM_CHARS = 16;
const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export type UlidFactory = () => string;

export interface UlidFactoryOptions {
  readonly clock?: Clock;
  /** Devuelve `count` bytes aleatorios. Por defecto node:crypto. */
  readonly random?: (count: number) => Uint8Array;
}

export function createUlidFactory(options: UlidFactoryOptions = {}): UlidFactory {
  const clock = options.clock ?? systemClock;
  const random = options.random ?? ((count: number) => new Uint8Array(randomBytes(count)));
  let lastTime = -1;
  let lastRandom = 0n;

  return () => {
    const now = clock.now();
    if (!Number.isSafeInteger(now) || now < 0 || now > TIME_MAX) {
      throw new CdError('invalid_argument', 'El reloj devolvió un instante fuera del rango de ULID', {
        details: { now },
      });
    }
    if (now <= lastTime) {
      // Mismo milisegundo, o el reloj retrocedió: se mantiene el tiempo anterior y se incrementa el aleatorio.
      lastRandom += 1n;
      if (lastRandom > RANDOM_MAX) {
        throw new CdError('id.overflow', 'Se agotó el espacio aleatorio de ULID dentro del mismo milisegundo');
      }
    } else {
      lastTime = now;
      const bytes = random(Number(RANDOM_BITS) / 8);
      if (bytes.length !== Number(RANDOM_BITS) / 8) {
        throw new CdError('invalid_argument', 'La fuente aleatoria debe devolver exactamente 10 bytes');
      }
      lastRandom = bytesToBigInt(bytes);
    }
    return encodeTime(lastTime) + encodeRandom(lastRandom);
  };
}

let defaultFactory: UlidFactory | undefined;

/** Genera un ULID con el generador compartido del proceso. */
export function ulid(): string {
  defaultFactory ??= createUlidFactory();
  return defaultFactory();
}

export function isUlid(value: string): boolean {
  return typeof value === 'string' && ULID_PATTERN.test(value);
}

/** Milisegundos de época codificados en el ULID. Lanza invalid_argument si el formato no es válido. */
export function ulidTime(id: string): number {
  if (!isUlid(id)) {
    throw new CdError('invalid_argument', 'Id ULID no válido', { details: { id } });
  }
  let time = 0;
  for (let index = 0; index < TIME_CHARS; index += 1) {
    time = time * 32 + ALPHABET.indexOf(id.charAt(index));
  }
  return time;
}

function encodeTime(time: number): string {
  let remaining = time;
  let out = '';
  for (let index = 0; index < TIME_CHARS; index += 1) {
    out = ALPHABET.charAt(remaining % 32) + out;
    remaining = Math.floor(remaining / 32);
  }
  return out;
}

function encodeRandom(value: bigint): string {
  let remaining = value;
  let out = '';
  for (let index = 0; index < RANDOM_CHARS; index += 1) {
    out = ALPHABET.charAt(Number(remaining & 31n)) + out;
    remaining >>= 5n;
  }
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value & RANDOM_MAX;
}
