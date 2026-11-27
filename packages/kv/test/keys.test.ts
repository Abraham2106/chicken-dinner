import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareBytes, bytesToHex } from '../src/bytes.ts';
import { KvError } from '../src/errors.ts';
import { decodeKey, encodeKey, keyAfter, prefixRange } from '../src/keys.ts';
import type { Key, KeyPart } from '../src/types.ts';

function roundTrip(key: Key): Key {
  return decodeKey(encodeKey(key));
}

describe('codificador de claves tupla', () => {
  it('decodifica lo que codifica para cada tipo, con enteros seguros como number', () => {
    assert.deepEqual(roundTrip(['a', 1, true, false, 2.5]), ['a', 1, true, false, 2.5]);
    assert.deepEqual(roundTrip([new Uint8Array([0, 0, 1])]), [new Uint8Array([0, 0, 1])]);
    assert.deepEqual(roundTrip([Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]), [
      Number.MAX_SAFE_INTEGER,
      -Number.MAX_SAFE_INTEGER,
    ]);
  });

  it('bigint decodifica como number si es seguro y como bigint si no', () => {
    assert.deepEqual(roundTrip([2n ** 60n, -(2n ** 60n)]), [2n ** 60n, -(2n ** 60n)]);
    assert.equal(typeof roundTrip([5n])[0], 'number');
  });

  it('0 y -0 son la misma clave; 0n es un tipo distinto con su propia codificación', () => {
    assert.equal(bytesToHex(encodeKey([0])), bytesToHex(encodeKey([-0])));
    assert.notEqual(bytesToHex(encodeKey([0])), bytesToHex(encodeKey([0n])));
  });

  it('escapa el byte 0x00 dentro de strings y bytes sin confundir tuplas', () => {
    assert.deepEqual(roundTrip(['a\u0000b', 'c']), ['a\u0000b', 'c']);
    assert.deepEqual(roundTrip([new Uint8Array([0, 255, 0])]), [new Uint8Array([0, 255, 0])]);
    const ab = encodeKey(['ab']);
    const aNul = encodeKey(['a\u0000']);
    assert.ok(compareBytes(aNul, ab) < 0);
  });

  it('el orden de bytes respeta el orden lógico de enteros, incluidos negativos largos', () => {
    const values: KeyPart[] = [-(2n ** 90n), -(2n ** 64n), -70000n, -256n, -255n, -1n, 0n, 1n, 255n, 256n, 70000n, 2n ** 64n, 2n ** 100n];
    const encoded = values.map((v) => encodeKey([v]));
    for (let i = 1; i < encoded.length; i++) {
      assert.ok(compareBytes(encoded[i - 1]!, encoded[i]!) < 0, `orden roto entre ${String(values[i - 1])} y ${String(values[i])}`);
    }
  });

  it('el orden de bytes respeta el orden de dobles con signo', () => {
    const values = [-Infinity, -1e300, -2.5, -0.5, 1e-300, 0.25, 3.5, 1e300, Infinity];
    const encoded = values.map((v) => encodeKey([v]));
    for (let i = 1; i < encoded.length; i++) assert.ok(compareBytes(encoded[i - 1]!, encoded[i]!) < 0);
  });

  it('ordena por tipo: bytes < string < enteros (bigint) < dobles < false < true', () => {
    const order: KeyPart[] = [new Uint8Array([1]), 'z', 1n << 40n, 0.5, false, true];
    const encoded = order.map((v) => encodeKey([v]));
    for (let i = 1; i < encoded.length; i++) assert.ok(compareBytes(encoded[i - 1]!, encoded[i]!) < 0);
  });

  it('prefixRange cubre exactamente las claves que empiezan por el prefijo', () => {
    const range = prefixRange(['users', 42]);
    const inside = encodeKey(['users', 42, 'profile']);
    const sibling = encodeKey(['users', 43]);
    const longer = encodeKey(['users', 42]);
    assert.ok(compareBytes(inside, range.start) >= 0 && compareBytes(inside, range.end) < 0);
    assert.ok(compareBytes(longer, range.start) >= 0 && compareBytes(longer, range.end) < 0);
    assert.ok(!(compareBytes(sibling, range.end) < 0));
  });

  it('keyAfter es la clave más pequeña estrictamente mayor', () => {
    const k = encodeKey(['k']);
    assert.ok(compareBytes(k, keyAfter(k)) < 0);
    assert.equal(keyAfter(k).length, k.length + 1);
  });

  it('rechaza NaN, tipos no soportados y claves de más de 2048 bytes', () => {
    assert.throws(() => encodeKey([Number.NaN]), (e: unknown) => e instanceof KvError && e.code === 'invalid_key');
    assert.throws(() => encodeKey([(() => 1) as unknown as KeyPart]), KvError);
    assert.throws(() => encodeKey([new Uint8Array(4096)]), (e: unknown) => e instanceof KvError && e.code === 'invalid_key');
    assert.throws(() => encodeKey('no-tupla' as unknown as Key), KvError);
  });

  it('rechaza strings con surrogates sueltos', () => {
    assert.throws(() => encodeKey(['\uDC00']), KvError);
    assert.doesNotThrow(() => encodeKey(['😀']));
  });

  it('decodificar bytes con código de tipo desconocido lanza corrupt', () => {
    assert.throws(() => decodeKey(Uint8Array.of(0x7f)), (e: unknown) => e instanceof KvError && e.code === 'corrupt');
  });

  it('decodificar una cadena sin terminador lanza corrupt', () => {
    assert.throws(() => decodeKey(Uint8Array.of(0x02, 0x61)), (e: unknown) => e instanceof KvError && e.code === 'corrupt');
  });
});
