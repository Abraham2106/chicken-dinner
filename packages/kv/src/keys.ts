// Codificador binario ordenable para claves tupla, inspirado en la tuple layer de
// FoundationDB. Propiedades:
//  - Comparar los bytes codificados (memcmp) da el mismo orden que la tupla lógica
//    dentro de cada tipo: bytes < string < enteros < doubles < false < true.
//  - Un prefijo de tupla codifica a un prefijo de bytes, así que un rango por
//    prefijo es [prefijo, prefijo + 0xff).
//  - Strings y bytes terminan en 0x00 y escapan 0x00 como 0x00 0xff: ninguna
//    tupla es prefijo de otra por error.
// Los number van siempre como float64 (orden numérico exacto para enteros seguros).
// Los bigint usan la codificación entera. Un entero decodificado es number cuando es
// seguro y bigint en otro caso; 5 y 5n son tipos distintos dentro de una clave.

import { ByteReader, ByteWriter, concatBytes, decodeText, encodeText } from './bytes.ts';
import { KvError } from './errors.ts';
import { LIMITS, type Key, type KeyPart } from './types.ts';

const CODE = {
  BYTES: 0x01,
  STRING: 0x02,
  INT_NEG_LONG: 0x0b,
  INT_ZERO: 0x14,
  INT_POS_LONG: 0x1d,
  DOUBLE: 0x21,
  FALSE: 0x26,
  TRUE: 0x27,
} as const;

const ONE = 1n;
const SIGN_BIT = 1n << 63n;
const MASK64 = (1n << 64n) - 1n;
const MAX_SHORT_INT_BYTES = 8;
const MAX_INT_BYTES = 255;

export interface KeyRange {
  readonly start: Uint8Array;
  readonly end: Uint8Array;
}

export function encodeKey(key: Key): Uint8Array {
  if (!Array.isArray(key)) throw new KvError('invalid_key', 'la clave debe ser una tupla (array)');
  const writer = new ByteWriter(32);
  for (const part of key) writePart(writer, part);
  const bytes = writer.toBytes();
  if (bytes.length > LIMITS.maxKeyBytes) {
    throw new KvError('invalid_key', `la clave ocupa ${bytes.length} bytes; el máximo es ${LIMITS.maxKeyBytes}`);
  }
  return bytes;
}

export function decodeKey(bytes: Uint8Array): Key {
  const reader = new ByteReader(bytes);
  const parts: KeyPart[] = [];
  while (!reader.done) parts.push(readPart(reader));
  return parts;
}

// Rango [start, end) de todas las claves que empiezan por la tupla prefijo.
export function prefixRange(prefix: Key): KeyRange {
  const start = encodeKey(prefix);
  return { start, end: concatBytes(start, Uint8Array.of(0xff)) };
}

// Menor clave de bytes estrictamente mayor que `bytes`.
export function keyAfter(bytes: Uint8Array): Uint8Array {
  return concatBytes(bytes, Uint8Array.of(0x00));
}

function writePart(writer: ByteWriter, part: KeyPart): void {
  if (typeof part === 'string') {
    writeTerminated(writer, CODE.STRING, encodeText(part, 'invalid_key'));
  } else if (typeof part === 'number') {
    if (Number.isNaN(part)) throw new KvError('invalid_key', 'NaN no es una parte de clave válida');
    // Todo number es float64: así el orden de bytes es numérico para cualquier mezcla de
    // enteros y fraccionarios. Los bigint usan la codificación entera (tipo distinto).
    writeDouble(writer, part);
  } else if (typeof part === 'bigint') {
    writeInt(writer, part);
  } else if (typeof part === 'boolean') {
    writer.byte(part ? CODE.TRUE : CODE.FALSE);
  } else if (part instanceof Uint8Array) {
    writeTerminated(writer, CODE.BYTES, part);
  } else {
    throw new KvError('invalid_key', `tipo de parte de clave no soportado: ${typeof part}`);
  }
}

function readPart(reader: ByteReader): KeyPart {
  const code = reader.byte();
  if (code === CODE.BYTES) return readTerminated(reader);
  if (code === CODE.STRING) return decodeText(readTerminated(reader), 'corrupt');
  if (code === CODE.FALSE) return false;
  if (code === CODE.TRUE) return true;
  if (code === CODE.DOUBLE) return readDouble(reader);
  if (code >= CODE.INT_NEG_LONG && code <= CODE.INT_POS_LONG) return readInt(code, reader);
  throw new KvError('corrupt', `código de tipo desconocido: 0x${code.toString(16)}`);
}

function writeTerminated(writer: ByteWriter, code: number, data: Uint8Array): void {
  writer.byte(code);
  for (const b of data) {
    if (b === 0x00) writer.byte(0x00).byte(0xff);
    else writer.byte(b);
  }
  writer.byte(0x00);
}

function readTerminated(reader: ByteReader): Uint8Array {
  const out = new ByteWriter(16);
  for (;;) {
    const b = reader.byte();
    if (b !== 0x00) {
      out.byte(b);
      continue;
    }
    if (!reader.done && reader.peek() === 0xff) {
      reader.byte();
      out.byte(0x00);
      continue;
    }
    return out.toBytes();
  }
}

function writeDouble(writer: ByteWriter, value: number): void {
  const normalized = Object.is(value, -0) ? 0 : value;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, normalized);
  let bits = view.getBigUint64(0);
  // Negativos: invertir todos los bits. Positivos: activar el bit de signo.
  bits = (bits & SIGN_BIT) !== 0n ? ~bits & MASK64 : bits | SIGN_BIT;
  view.setBigUint64(0, bits);
  writer.byte(CODE.DOUBLE).bytes(new Uint8Array(view.buffer));
}

function readDouble(reader: ByteReader): number {
  const view = new DataView(reader.bytes(8).buffer);
  let bits = view.getBigUint64(0);
  bits = (bits & SIGN_BIT) !== 0n ? bits ^ SIGN_BIT : ~bits & MASK64;
  view.setBigUint64(0, bits);
  return view.getFloat64(0);
}

function byteLength(magnitude: bigint): number {
  let n = 0;
  for (let x = magnitude; x > 0n; x >>= 8n) n++;
  return n;
}

function writeBigEndian(writer: ByteWriter, value: bigint, length: number): void {
  for (let i = length - 1; i >= 0; i--) writer.byte(Number((value >> BigInt(8 * i)) & 0xffn));
}

function readBigEndian(reader: ByteReader, length: number): bigint {
  let value = 0n;
  for (const b of reader.bytes(length)) value = (value << 8n) | BigInt(b);
  return value;
}

// Negativos: se codifica value + (2^(8n) - 1), que conserva el orden dentro de la misma longitud.
function negativeBias(length: number): bigint {
  return (ONE << BigInt(8 * length)) - ONE;
}

function writeInt(writer: ByteWriter, value: bigint): void {
  if (value === 0n) {
    writer.byte(CODE.INT_ZERO);
    return;
  }
  if (value > 0n) {
    const n = byteLength(value);
    if (n > MAX_INT_BYTES) throw new KvError('invalid_key', 'entero demasiado grande para una clave');
    if (n <= MAX_SHORT_INT_BYTES) writer.byte(CODE.INT_ZERO + n);
    else writer.byte(CODE.INT_POS_LONG).byte(n);
    writeBigEndian(writer, value, n);
    return;
  }
  let n = 1;
  while (negativeBias(n) + value < 0n) n++;
  if (n > MAX_INT_BYTES) throw new KvError('invalid_key', 'entero demasiado grande para una clave');
  if (n <= MAX_SHORT_INT_BYTES) writer.byte(CODE.INT_ZERO - n);
  else writer.byte(CODE.INT_NEG_LONG).byte(MAX_INT_BYTES - n);
  writeBigEndian(writer, negativeBias(n) + value, n);
}

function readInt(code: number, reader: ByteReader): number | bigint {
  let value: bigint;
  if (code === CODE.INT_ZERO) {
    value = 0n;
  } else if (code > CODE.INT_ZERO && code <= CODE.INT_ZERO + MAX_SHORT_INT_BYTES) {
    value = readBigEndian(reader, code - CODE.INT_ZERO);
  } else if (code === CODE.INT_POS_LONG) {
    value = readBigEndian(reader, reader.byte());
  } else if (code >= CODE.INT_ZERO - MAX_SHORT_INT_BYTES && code < CODE.INT_ZERO) {
    const n = CODE.INT_ZERO - code;
    value = readBigEndian(reader, n) - negativeBias(n);
  } else {
    const n = MAX_INT_BYTES - reader.byte();
    value = readBigEndian(reader, n) - negativeBias(n);
  }
  return Number.isSafeInteger(Number(value)) && BigInt(Number(value)) === value ? Number(value) : value;
}
