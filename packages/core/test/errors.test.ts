import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CdError, isCdError, isValidErrorCode, toCdError } from '../src/errors.ts';
import { redact, isSensitiveKey, REDACTED } from '../src/redact.ts';

describe('CdError', () => {
  it('expone code, message, details congelados y retryable false por defecto', () => {
    const error = new CdError('config.invalid', 'mala config', { details: { field: 'port' } });
    assert.equal(error.name, 'CdError');
    assert.equal(error.code, 'config.invalid');
    assert.equal(error.message, 'mala config');
    assert.equal(error.retryable, false);
    assert.deepEqual(error.details, { field: 'port' });
    assert.ok(Object.isFrozen(error.details));
    assert.ok(error instanceof Error);
  });

  it('conserva la causa original', () => {
    const cause = new Error('socket');
    assert.equal(new CdError('internal', 'fallo', { cause }).cause, cause);
  });

  it('rechaza códigos que no siguen la convención', () => {
    for (const code of ['', 'Config.Invalid', '1abc', 'a..b', 'a-b', 'a.']) {
      assert.throws(() => new CdError(code, 'x'), TypeError, code);
    }
    assert.equal(isValidErrorCode('kv.conflict'), true);
    assert.equal(isValidErrorCode('plugin.missing_dependency'), true);
  });

  it('toJSON redacta secretos en details y en la causa', () => {
    const error = new CdError('internal', 'x', {
      details: { apiKey: 'sk-live', tokens: 42, nested: { password: 'p' } },
      cause: { authorization: 'Bearer abc' },
      retryable: true,
    });
    const json = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;
    assert.deepEqual(json.details, { apiKey: REDACTED, tokens: 42, nested: { password: REDACTED } });
    assert.deepEqual(json.cause, { authorization: REDACTED });
    assert.equal(json.retryable, true);
    assert.equal(json.code, 'internal');
    assert.equal(json.stack, undefined);
  });

  it('isCdError distingue por código opcional', () => {
    const error = new CdError('timeout', 't');
    assert.equal(isCdError(error), true);
    assert.equal(isCdError(error, 'timeout'), true);
    assert.equal(isCdError(error, 'cancelled'), false);
    assert.equal(isCdError(new Error('x')), false);
  });

  it('toCdError envuelve valores arbitrarios y deja pasar CdError', () => {
    const original = new CdError('cancelled', 'c');
    assert.equal(toCdError(original), original);
    const wrapped = toCdError(new Error('boom'));
    assert.equal(wrapped.code, 'internal');
    assert.equal(wrapped.message, 'boom');
    assert.equal(toCdError('texto').message, 'Error inesperado');
  });
});

describe('redact', () => {
  it('detecta claves sensibles por nombre normalizado', () => {
    for (const key of ['password', 'API_KEY', 'access-token', 'clientSecret', 'Authorization', 'privateKey']) {
      assert.equal(isSensitiveKey(key), true, key);
    }
    for (const key of ['tokens', 'maxTokens', 'name', 'secretary']) {
      assert.equal(isSensitiveKey(key), false, key);
    }
  });

  it('respeta extraKeys', () => {
    assert.deepEqual(redact({ ssn: '123' }, { extraKeys: ['SSN'] }), { ssn: REDACTED });
  });

  it('normaliza tipos no JSON y no muta la entrada', () => {
    const input = {
      big: 10n,
      nan: Number.NaN,
      when: new Date(0),
      bytes: new Uint8Array(3),
      map: new Map<string, unknown>([
        ['token', 'x'],
        ['ok', 1],
      ]),
      set: new Set([1, 2]),
      fn: function named() {},
      skipped: undefined,
    };
    const out = redact(input) as Record<string, unknown>;
    assert.deepEqual(out, {
      big: '10',
      nan: 'NaN',
      when: '1970-01-01T00:00:00.000Z',
      bytes: '[bytes 3]',
      map: { token: REDACTED, ok: 1 },
      set: [1, 2],
      fn: '[Function named]',
    });
    assert.equal(input.big, 10n);
  });

  it('marca ciclos y trunca por profundidad', () => {
    const node: Record<string, unknown> = { name: 'n' };
    node.self = node;
    assert.deepEqual(redact(node), { name: 'n', self: '[Circular]' });
    assert.deepEqual(redact({ a: { b: { c: 1 } } }, { maxDepth: 1 }), { a: '[Truncated]' });
  });

  it('serializa errores con name, message, code y causa', () => {
    const error = Object.assign(new Error('m'), { code: 'E1' });
    assert.deepEqual(redact(error), { name: 'Error', message: 'm', code: 'E1' });
  });
});
