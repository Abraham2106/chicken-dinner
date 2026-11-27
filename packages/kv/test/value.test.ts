import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { KvError } from '../src/errors.ts';
import { CODEC_VERSION, decodeValue, encodeValue } from '../src/value.ts';

function isCorrupt(error: unknown): boolean {
  return error instanceof KvError && error.code === 'corrupt';
}

describe('codec de valores', () => {
  it('empieza por la versión del codec', () => {
    assert.equal(encodeValue(1)[0], CODEC_VERSION);
  });

  it('round-trip de objetos anidados, arrays, Map, Set, Date y bigint negativos', () => {
    const value = {
      list: [1, 'two', [3n, -4n, 0n]],
      map: new Map<unknown, unknown>([
        ['k', { deep: true }],
        [2, new Set(['x'])],
      ]),
      date: new Date(86_400_000),
      bytes: new Uint8Array([7, 8]),
      missing: undefined,
      nothing: null,
    };
    assert.deepEqual(decodeValue(encodeValue(value)), value);
  });

  it('conserva NaN, infinitos y -0 como number de float64', () => {
    assert.ok(Number.isNaN(decodeValue(encodeValue(Number.NaN)) as number));
    assert.equal(decodeValue(encodeValue(Number.POSITIVE_INFINITY)), Number.POSITIVE_INFINITY);
    assert.equal(Object.is(decodeValue(encodeValue(-0)), -0), true);
  });

  it('crea __proto__ como propiedad propia y no cambia el prototipo', () => {
    const decoded = decodeValue(encodeValue(JSON.parse('{"__proto__":{"polluted":true}}'))) as Record<string, unknown>;
    assert.equal(Object.getPrototypeOf(decoded), Object.prototype);
    assert.equal(Object.prototype.hasOwnProperty.call(decoded, '__proto__'), true);
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
  });

  it('rechaza funciones, símbolos, instancias de clase y referencias circulares', () => {
    class Point {
      x = 1;
    }
    const cycle: Record<string, unknown> = {};
    cycle['me'] = cycle;
    for (const bad of [() => 1, Symbol('s'), new Point(), cycle]) {
      assert.throws(() => encodeValue(bad), (e: unknown) => e instanceof KvError && e.code === 'invalid_value');
    }
  });

  it('rechaza strings con surrogates sueltos', () => {
    assert.throws(() => encodeValue('\uD800'), (e: unknown) => e instanceof KvError && e.code === 'invalid_value');
  });

  it('una versión desconocida o bytes truncados lanzan corrupt', () => {
    const bytes = encodeValue('hola');
    const wrongVersion = Uint8Array.from(bytes);
    wrongVersion[0] = 99;
    assert.throws(() => decodeValue(wrongVersion), isCorrupt);
    assert.throws(() => decodeValue(bytes.slice(0, bytes.length - 1)), isCorrupt);
    assert.throws(() => decodeValue(new Uint8Array(0)), isCorrupt);
  });

  it('bytes sobrantes tras el valor lanzan corrupt', () => {
    const bytes = encodeValue(1);
    const extended = new Uint8Array(bytes.length + 1);
    extended.set(bytes);
    assert.throws(() => decodeValue(extended), isCorrupt);
  });

  it('una etiqueta desconocida lanza corrupt', () => {
    assert.throws(() => decodeValue(Uint8Array.of(CODEC_VERSION, 200)), isCorrupt);
  });
});
