// Utilidades de bytes sin dependencias: escritor y lector binarios, comparación
// lexicográfica (la misma que usa SQLite para BLOB), hex y base64url.

import { KvError, type KvErrorCode } from './errors.ts';

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) {
    throw new KvError('corrupt', 'hex inválido');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new KvError('invalid_cursor', 'base64url inválido');
  return new Uint8Array(Buffer.from(text, 'base64url'));
}

// Detecta cadenas con surrogates sueltos: UTF-8 no puede representarlos sin pérdida.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function encodeText(text: string, code: KvErrorCode): Uint8Array {
  if (LONE_SURROGATE.test(text)) throw new KvError(code, 'la cadena contiene surrogates sin par');
  return encoder.encode(text);
}

export function decodeText(bytes: Uint8Array, code: KvErrorCode): string {
  try {
    return decoder.decode(bytes);
  } catch (cause) {
    throw new KvError(code, 'texto UTF-8 inválido', { cause });
  }
}

export class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initial = 64) {
    this.buf = new Uint8Array(Math.max(16, initial));
  }

  private ensure(extra: number): void {
    const needed = this.len + extra;
    if (needed <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < needed) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  byte(value: number): this {
    this.ensure(1);
    this.buf[this.len++] = value & 0xff;
    return this;
  }

  bytes(data: Uint8Array): this {
    this.ensure(data.length);
    this.buf.set(data, this.len);
    this.len += data.length;
    return this;
  }

  // Float64 big-endian.
  f64(value: number): this {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    return this.bytes(new Uint8Array(view.buffer));
  }

  // Entero sin signo en LEB128 (longitudes y contadores).
  varuint(value: number): this {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new KvError('invalid_value', 'varuint fuera de rango');
    }
    let n = value;
    while (n >= 0x80) {
      this.byte((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    return this.byte(n);
  }

  get length(): number {
    return this.len;
  }

  toBytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

export class ByteReader {
  private readonly data: Uint8Array;
  private pos = 0;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  get done(): boolean {
    return this.pos >= this.data.length;
  }

  peek(): number {
    if (this.pos >= this.data.length) throw new KvError('corrupt', 'fin inesperado de datos');
    return this.data[this.pos] ?? 0;
  }

  byte(): number {
    const value = this.peek();
    this.pos++;
    return value;
  }

  bytes(length: number): Uint8Array {
    if (length < 0 || this.pos + length > this.data.length) {
      throw new KvError('corrupt', 'fin inesperado de datos');
    }
    const out = this.data.slice(this.pos, this.pos + length);
    this.pos += length;
    return out;
  }

  f64(): number {
    const view = new DataView(this.bytes(8).buffer);
    return view.getFloat64(0);
  }

  varuint(): number {
    let result = 0;
    let scale = 1;
    for (let i = 0; i < 9; i++) {
      const b = this.byte();
      result += (b & 0x7f) * scale;
      if ((b & 0x80) === 0) {
        if (!Number.isSafeInteger(result)) throw new KvError('corrupt', 'varuint fuera de rango');
        return result;
      }
      scale *= 0x80;
    }
    throw new KvError('corrupt', 'varuint demasiado largo');
  }
}
