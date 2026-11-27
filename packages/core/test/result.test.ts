import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CdError } from '../src/errors.ts';
import { all, andThen, err, fromPromise, map, mapErr, ok, tryCatch, unwrap, unwrapOr } from '../src/result.ts';
import { formatDuration, parseDuration } from '../src/duration.ts';

describe('Result', () => {
  it('map y andThen solo actúan sobre ok', () => {
    assert.deepEqual(map(ok(2), (n) => n * 3), ok(6));
    const failed = err('e');
    assert.equal(map(failed, () => 1), failed);
    assert.deepEqual(andThen(ok(2), (n) => ok(n + 1)), ok(3));
    assert.deepEqual(andThen(ok(2), () => err('no')), err('no'));
  });

  it('mapErr transforma solo el error', () => {
    assert.deepEqual(mapErr(err(1), (e) => `E${e}`), err('E1'));
    assert.deepEqual(mapErr(ok('v'), () => 'x'), ok('v'));
  });

  it('unwrap lanza el error; si no es Error lo envuelve en CdError', () => {
    assert.equal(unwrap(ok(5)), 5);
    const boom = new CdError('timeout', 'tarde');
    assert.throws(() => unwrap(err(boom)), (e: unknown) => e === boom);
    assert.throws(() => unwrap(err('texto')), (e: unknown) => e instanceof CdError && e.code === 'internal');
    assert.equal(unwrapOr(err('x'), 7), 7);
    assert.equal(unwrapOr(ok(1), 7), 1);
  });

  it('tryCatch y fromPromise capturan excepciones como CdError', async () => {
    const sync = tryCatch(() => {
      throw new Error('sync');
    });
    assert.equal(sync.ok, false);
    assert.equal(sync.ok === false && sync.error.code, 'internal');
    assert.deepEqual(tryCatch(() => 3), ok(3));

    assert.deepEqual(await fromPromise(Promise.resolve(4)), ok(4));
    const failed = await fromPromise(Promise.reject(new Error('async')), (cause) => `mapped:${(cause as Error).message}`);
    assert.deepEqual(failed, err('mapped:async'));
  });

  it('all devuelve el primer error o todos los valores', () => {
    assert.deepEqual(all([ok(1), ok(2)]), ok([1, 2]));
    assert.deepEqual(all<number, string>([ok(1), err('a'), err('b')]), err('a'));
    assert.deepEqual(all([]), ok([]));
  });
});

describe('duraciones', () => {
  it('parsea unidades, combinaciones y decimales', () => {
    assert.deepEqual(parseDuration('250ms'), ok(250));
    assert.deepEqual(parseDuration('5m'), ok(300_000));
    assert.deepEqual(parseDuration('1h30m'), ok(5_400_000));
    assert.deepEqual(parseDuration('1.5h'), ok(5_400_000));
    assert.deepEqual(parseDuration('2d'), ok(172_800_000));
    assert.deepEqual(parseDuration('  10s '), ok(10_000));
  });

  it('rechaza formatos inválidos con invalid_duration', () => {
    for (const input of ['', '   ', '5', 'm5', '5x', '1h 30m', '-5s', '5mm']) {
      const result = parseDuration(input);
      assert.equal(result.ok, false, input);
      assert.equal(!result.ok && result.error.code, 'invalid_duration', input);
    }
  });

  it('formatDuration hace el camino inverso', () => {
    assert.equal(formatDuration(0), '0ms');
    assert.equal(formatDuration(5_400_000), '1h30m');
    assert.equal(formatDuration(90_061_001), '1d1h1m1s1ms');
    for (const text of ['5m', '1h30m', '2d', '999ms']) {
      const parsed = parseDuration(text);
      assert.ok(parsed.ok);
      assert.equal(formatDuration(parsed.value), text);
    }
    assert.throws(() => formatDuration(-1), CdError);
    assert.throws(() => formatDuration(Number.NaN), CdError);
  });
});
