import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPineconeError } from '../src/errors.ts';
import { rankPositions, rankedIds, reciprocalRankFusion } from '../src/fusion.ts';

describe('reciprocal rank fusion', () => {
  it('suma 1/(k+rank) por ranking y ordena por puntuación', () => {
    const scores = reciprocalRankFusion([['a', 'b', 'c'], ['b', 'a', 'd']]);
    assert.ok(Math.abs((scores.get('a') ?? 0) - (1 / 61 + 1 / 62)) < 1e-12);
    assert.ok(Math.abs((scores.get('b') ?? 0) - (1 / 62 + 1 / 61)) < 1e-12);
    assert.ok(Math.abs((scores.get('c') ?? 0) - 1 / 63) < 1e-12);
    assert.ok(Math.abs((scores.get('d') ?? 0) - 1 / 63) < 1e-12);
    assert.deepEqual(rankedIds(scores), ['a', 'b', 'c', 'd']);
  });

  it('un id repetido dentro de un ranking contribuye una sola vez', () => {
    const scores = reciprocalRankFusion([['a', 'a', 'b']]);
    assert.ok(Math.abs((scores.get('a') ?? 0) - 1 / 61) < 1e-12);
    assert.ok(Math.abs((scores.get('b') ?? 0) - 1 / 63) < 1e-12);
  });

  it('respeta k y rechaza valores inválidos', () => {
    const scores = reciprocalRankFusion([['x'], ['x']], 1);
    assert.ok(Math.abs((scores.get('x') ?? 0) - 1) < 1e-12);
    assert.throws(() => reciprocalRankFusion([['x']], 0), (error: unknown) => isPineconeError(error, 'invalid_input'));
    assert.throws(() => reciprocalRankFusion([['']]), (error: unknown) => isPineconeError(error, 'invalid_input'));
  });

  it('rankPositions conserva la primera aparición', () => {
    assert.deepEqual([...rankPositions(['b', 'a', 'b']).entries()], [['b', 1], ['a', 2]]);
  });
});
