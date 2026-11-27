// Codec estructurado y versionado para valores. Formato:
//   byte 0: versión del codec (CODEC_VERSION)
//   resto : un valor etiquetado, recursivo
// Tipos: undefined, null, boolean, number (float64), bigint (signo + magnitud),
// string (UTF-8 estricto), Uint8Array, Date, Array, Map, Set y objetos planos.
// Los objetos planos se reconstruyen con Object.fromEntries, así que una clave
// "__proto__" queda como propiedad propia y no altera el prototipo.

import { ByteReader, ByteWriter, decodeText, encodeText } from './bytes.ts';
import { KvError } from './errors.ts';

export const CODEC_VERSION = 1;
const MAX_DEPTH = 256;

const TAG = {
  UNDEFINED: 0,
  NULL: 1,
  FALSE: 2,
  TRUE: 3,
  NUMBER: 4,
  BIGINT: 5,
  STRING: 6,
  BYTES: 7,
  ARRAY: 8,
  OBJECT: 9,
  DATE: 10,
  MAP: 11,
  SET: 12,
} as const;

export function encodeValue(value: unknown): Uint8Array {
  const writer = new ByteWriter(64);
  writer.byte(CODEC_VERSION);
  writeValue(writer, value, new Set<object>(), 0);
  return writer.toBytes();
}

export function decodeValue(bytes: Uint8Array): unknown {
  if (bytes.length === 0) throw new KvError('corrupt', 'valor vacío');
  const reader = new ByteReader(bytes);
  const version = reader.byte();
  if (version !== CODEC_VERSION) {
    throw new KvError('corrupt', `versión de codec desconocida: ${version}`);
  }
  const value = readValue(reader, 0);
  if (!reader.done) throw new KvError('corrupt', 'bytes sobrantes tras el valor');
  return value;
}

function writeValue(writer: ByteWriter, value: unknown, seen: Set<object>, depth: number): void {
  if (depth > MAX_DEPTH) throw new KvError('invalid_value', 'valor demasiado anidado');
  if (value === undefined) {
    writer.byte(TAG.UNDEFINED);
  } else if (value === null) {
    writer.byte(TAG.NULL);
  } else if (typeof value === 'boolean') {
    writer.byte(value ? TAG.TRUE : TAG.FALSE);
  } else if (typeof value === 'number') {
    writer.byte(TAG.NUMBER).f64(value);
  } else if (typeof value === 'bigint') {
    const magnitude = value < 0n ? -value : value;
    const digits = magnitudeBytes(magnitude);
    writer.byte(TAG.BIGINT).byte(value < 0n ? 1 : 0).varuint(digits.length).bytes(digits);
  } else if (typeof value === 'string') {
    const data = encodeText(value, 'invalid_value');
    writer.byte(TAG.STRING).varuint(data.length).bytes(data);
  } else if (value instanceof Uint8Array) {
    writer.byte(TAG.BYTES).varuint(value.length).bytes(value);
  } else if (typeof value === 'object') {
    writeObject(writer, value, seen, depth);
  } else {
    throw new KvError('invalid_value', `tipo no serializable: ${typeof value}`);
  }
}

function writeObject(writer: ByteWriter, value: object, seen: Set<object>, depth: number): void {
  if (value instanceof Date) {
    writer.byte(TAG.DATE).f64(value.getTime());
    return;
  }
  if (seen.has(value)) throw new KvError('invalid_value', 'referencia circular');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      writer.byte(TAG.ARRAY).varuint(value.length);
      for (const item of value) writeValue(writer, item, seen, depth + 1);
    } else if (value instanceof Map) {
      writer.byte(TAG.MAP).varuint(value.size);
      for (const [k, v] of value) {
        writeValue(writer, k, seen, depth + 1);
        writeValue(writer, v, seen, depth + 1);
      }
    } else if (value instanceof Set) {
      writer.byte(TAG.SET).varuint(value.size);
      for (const item of value) writeValue(writer, item, seen, depth + 1);
    } else {
      const proto = Object.getPrototypeOf(value) as unknown;
      if (proto !== Object.prototype && proto !== null) {
        throw new KvError('invalid_value', 'solo se serializan objetos planos, Date, Map, Set, Array y Uint8Array');
      }
      const entries = Object.entries(value);
      writer.byte(TAG.OBJECT).varuint(entries.length);
      for (const [k, v] of entries) {
        const name = encodeText(k, 'invalid_value');
        writer.varuint(name.length).bytes(name);
        writeValue(writer, v, seen, depth + 1);
      }
    }
  } finally {
    seen.delete(value);
  }
}

function readValue(reader: ByteReader, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new KvError('corrupt', 'valor demasiado anidado');
  const tag = reader.byte();
  switch (tag) {
    case TAG.UNDEFINED:
      return undefined;
    case TAG.NULL:
      return null;
    case TAG.FALSE:
      return false;
    case TAG.TRUE:
      return true;
    case TAG.NUMBER:
      return reader.f64();
    case TAG.BIGINT: {
      const negative = reader.byte() === 1;
      const digits = reader.bytes(reader.varuint());
      let magnitude = 0n;
      for (const b of digits) magnitude = (magnitude << 8n) | BigInt(b);
      return negative ? -magnitude : magnitude;
    }
    case TAG.STRING:
      return decodeText(reader.bytes(reader.varuint()), 'corrupt');
    case TAG.BYTES:
      return reader.bytes(reader.varuint());
    case TAG.DATE:
      return new Date(reader.f64());
    case TAG.ARRAY: {
      const count = reader.varuint();
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push(readValue(reader, depth + 1));
      return out;
    }
    case TAG.MAP: {
      const count = reader.varuint();
      const out = new Map<unknown, unknown>();
      for (let i = 0; i < count; i++) {
        const k = readValue(reader, depth + 1);
        out.set(k, readValue(reader, depth + 1));
      }
      return out;
    }
    case TAG.SET: {
      const count = reader.varuint();
      const out = new Set<unknown>();
      for (let i = 0; i < count; i++) out.add(readValue(reader, depth + 1));
      return out;
    }
    case TAG.OBJECT: {
      const count = reader.varuint();
      const entries: [string, unknown][] = [];
      for (let i = 0; i < count; i++) {
        const name = decodeText(reader.bytes(reader.varuint()), 'corrupt');
        entries.push([name, readValue(reader, depth + 1)]);
      }
      return Object.fromEntries(entries);
    }
    default:
      throw new KvError('corrupt', `etiqueta de valor desconocida: ${tag}`);
  }
}

function magnitudeBytes(magnitude: bigint): Uint8Array {
  const out: number[] = [];
  for (let x = magnitude; x > 0n; x >>= 8n) out.unshift(Number(x & 0xffn));
  return Uint8Array.from(out);
}
