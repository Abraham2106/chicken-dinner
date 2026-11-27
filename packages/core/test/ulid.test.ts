import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createUlidFactory, isUlid, ulid, ulidTime } from '../src/ulid.ts';
import { createManualClock } from '../src/testing.ts';
import { CdError } from '../src/errors.ts';

const zeros = (count: number): Uint8Array => new Uint8Array(count);

describe('ULID', () => {
  it('genera 26 caracteres Crockford y el tiempo es recuperable', () => {
    const clock = createManualClock(1_700_000_000_123);
    const next = createUlidFactory({ clock, random: zeros });
    const id = next();
    assert.equal(id.length, 26);
    assert.equal(isUlid(id), true);
    assert.equal(ulidTime(id), 1_700_000_000_123);
  });

  it('es monotónico dentro del mismo milisegundo y entre milisegundos', () => {
    const clock = createManualClock(5000);
    const next = createUlidFactory({ clock, random: zeros });
    const ids = [next(), next(), next()];
    clock.advance(1);
    ids.push(next());
    const sorted = [...ids].sort();
    assert.deepEqual(ids, sorted);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids[1]?.slice(0, 10), ids[0]?.slice(0, 10));
  });

  it('si el reloj retrocede sigue siendo monotónico', () => {
    const clock = createManualClock(9000);
    const next = createUlidFactory({ clock, random: zeros });
    const first = next();
    clock.set(8000);
    const second = next();
    assert.ok(second > first);
    assert.equal(ulidTime(second), 9000);
  });

  it('el generador compartido produce ids únicos y ordenados', () => {
    const ids = Array.from({ length: 200 }, () => ulid());
    assert.equal(new Set(ids).size, 200);
    assert.deepEqual([...ids].sort(), ids);
  });

  it('valida el reloj, la fuente aleatoria y el formato', () => {
    assert.throws(() => createUlidFactory({ clock: createManualClock(-1), random: zeros })(), CdError);
    assert.throws(() => createUlidFactory({ clock: createManualClock(1), random: () => zeros(4) })(), CdError);
    assert.equal(isUlid('not-a-ulid'), false);
    assert.equal(isUlid('8ZZZZZZZZZZZZZZZZZZZZZZZZZ'), false);
    assert.throws(() => ulidTime('abc'), CdError);
  });
});
