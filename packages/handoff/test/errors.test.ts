// Errores tipados del paquete: códigos estables, propagación de cause/status y
// fallos que nunca se degradan a "no hay relevo" ni a lista vacía.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HANDOFF_ERROR_CODES,
  HandoffError,
  assertHandoff,
  isHandoffError,
  nodeFsStore,
  parseHandoff,
  readChain,
  resolveEndpoint,
  toBrief,
  validateHandoff,
} from '../src/index.ts';
import { createMemoryHandoffStore, fixtureHandoff } from '../src/testing.ts';

describe('errores tipados', () => {
  it('expone códigos estables y únicos', () => {
    assert.deepEqual([...HANDOFF_ERROR_CODES], [
      'invalid_handoff',
      'invalid_option',
      'not_found',
      'parse',
      'io',
      'transport',
      'api',
      'brief_budget',
      'incomplete',
    ]);
    assert.equal(new Set(HANDOFF_ERROR_CODES).size, HANDOFF_ERROR_CODES.length);
  });

  it('conserva nombre, código, status y cause', () => {
    const cause = new Error('origen');
    const error = new HandoffError('api', 'fallo remoto', { cause, status: 503 });
    assert.equal(error.name, 'HandoffError');
    assert.equal(error.code, 'api');
    assert.equal(error.status, 503);
    assert.equal(error.cause, cause);
    assert.equal(new HandoffError('parse', 'sin status').status, null);
  });

  it('isHandoffError filtra por instancia y por código', () => {
    const error = new HandoffError('parse', 'roto');
    assert.equal(isHandoffError(error), true);
    assert.equal(isHandoffError(error, 'parse'), true);
    assert.equal(isHandoffError(error, 'io'), false);
    assert.equal(isHandoffError(new Error('otro')), false);
    assert.equal(isHandoffError(undefined), false);
  });

  it('assertHandoff lanza invalid_handoff con las rutas de todos los problemas', () => {
    assert.throws(
      () => assertHandoff({ schema: 'otro', id: 'mal id!' }),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'invalid_handoff'));
        assert.match(error.message, /schema:pattern/);
        assert.match(error.message, /id:pattern/);
        assert.match(error.message, /identity:type/);
        return true;
      },
    );
  });

  it('validateHandoff recopila los problemas en orden fijo, sin valores', () => {
    const result = validateHandoff({ ...fixtureHandoff(), schema: 'otro', objective: '', parent: 'mal id!' });
    assert.equal(result.ok, false);
    if (result.ok) assert.fail('se esperaban problemas');
    const paths = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    assert.ok(paths.includes('schema:pattern'));
    assert.ok(paths.includes('objective:empty'));
    assert.ok(paths.includes('parent:pattern'));
    assert.ok(result.issues.every((issue) => !issue.message.includes('supersecreto')));
  });

  it('parseHandoff distingue JSON inválido de relevo inválido', () => {
    assert.throws(
      () => parseHandoff('{'),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'parse'));
        assert.ok(error.cause instanceof SyntaxError);
        return true;
      },
    );
    assert.throws(
      () => parseHandoff('{"schema":"handoff/v1"}'),
      (error: unknown) => isHandoffError(error, 'invalid_handoff'),
    );
  });

  it('toBrief rechaza presupuestos inválidos y falla si el mínimo no cabe', () => {
    const handoff = fixtureHandoff();
    for (const maxTokens of [0, -1, 1.5, Number.NaN]) {
      assert.throws(
        () => toBrief(handoff, { maxTokens }),
        (error: unknown) => isHandoffError(error, 'invalid_option'),
      );
    }
    assert.throws(
      () => toBrief(handoff, { maxTokens: 1 }),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'brief_budget'));
        assert.match(error.message, /límite es 1/);
        return true;
      },
    );
  });

  it('resolveEndpoint rechaza segmentos, token vacío y baseUrl inválida', () => {
    assert.throws(
      () => resolveEndpoint({ kind: 'gateway', provider: 'mal/provider', connectionId: 'c1' }),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    assert.throws(
      () => resolveEndpoint({ kind: 'gateway', provider: 'p1', connectionId: 'mal id' }),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    for (const segment of ['.', '..']) {
      assert.throws(
        () => resolveEndpoint({ kind: 'gateway', provider: segment, connectionId: 'c1' }),
        (error: unknown) => isHandoffError(error, 'invalid_option'),
      );
      assert.throws(
        () => resolveEndpoint({ kind: 'gateway', provider: 'p1', connectionId: segment }),
        (error: unknown) => isHandoffError(error, 'invalid_option'),
      );
    }
    assert.throws(
      () => resolveEndpoint({ kind: 'token', baseUrl: 'https://example.test', token: '' }),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    assert.throws(
      () => resolveEndpoint({ kind: 'token', baseUrl: 'no es url', token: 't1' }),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
  });

  it('readChain valida maxLinks y distingue ciclo de cadena larga', async () => {
    const store = createMemoryHandoffStore();
    await assert.rejects(
      () => readChain(store, 'relay-001', 0),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    await assert.rejects(
      () => readChain(store, 'relay-001', 1.5),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
    await store.write(fixtureHandoff({ id: 'cycle-1', parent: 'cycle-1' }));
    await assert.rejects(
      () => readChain(store, 'cycle-1'),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'invalid_handoff'));
        assert.match(error.message, /ciclo/);
        return true;
      },
    );
    await store.write(fixtureHandoff({ id: 'chain-root' }));
    await store.write(fixtureHandoff({ id: 'chain-child', parent: 'chain-root' }));
    await assert.rejects(
      () => readChain(store, 'chain-child', 1),
      (error: unknown) => {
        assert.ok(isHandoffError(error, 'invalid_handoff'));
        assert.match(error.message, /cadena más larga/);
        return true;
      },
    );
  });

  it('un id inválido se rechaza antes de tocar el disco', async () => {
    const store = nodeFsStore({ dir: 'no-usar' });
    await assert.rejects(
      () => store.read('../secreto'),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
  });
});
