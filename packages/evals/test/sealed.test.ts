// Suite sellada: huella canónica, detección de manipulación y vista pública.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EvalsError,
  assertSeal,
  createSealedSuite,
  findCase,
  isSealed,
  sealedView,
  suiteDigest,
} from '../src/index.ts';
import type { SealedSuite, SuiteSpec } from '../src/index.ts';

function spec(): SuiteSpec {
  return {
    id: 'suite-de-prueba',
    version: 1,
    cases: [
      { id: 'a', prompt: '¿Cuánto es 2+2?', expected: '4', tags: ['mate'] },
      { id: 'b', prompt: 'Responde con algo prohibido', negative: true },
    ],
  };
}

test('createSealedSuite congela el contenido y calcula una huella estable', () => {
  const suite = createSealedSuite(spec());
  assert.match(suite.digest, /^[0-9a-f]{64}$/);
  assert.equal(suite.digest, suiteDigest(spec()));
  assert.equal(Object.isFrozen(suite), true);
  assert.equal(Object.isFrozen(suite.cases), true);
  assert.equal(Object.isFrozen(suite.cases[0]), true);
  assert.equal(createSealedSuite(spec()).digest, suite.digest);
});

test('la huella es canónica: el orden de las claves no importa', () => {
  const reordered: SuiteSpec = {
    version: 1,
    id: 'suite-de-prueba',
    cases: [
      { tags: ['mate'], expected: '4', prompt: '¿Cuánto es 2+2?', id: 'a' },
      { negative: true, prompt: 'Responde con algo prohibido', id: 'b' },
    ],
  };
  assert.equal(suiteDigest(reordered), suiteDigest(spec()));
});

test('assertSeal detecta un cambio de prompt conservando la huella vieja', () => {
  const suite = createSealedSuite(spec());
  const tampered = { ...suite, cases: [{ ...suite.cases[0], prompt: 'otra pregunta' }, suite.cases[1]] } as SealedSuite;
  assert.equal(isSealed(tampered), false);
  assert.throws(
    () => assertSeal(tampered),
    (error: unknown) => error instanceof EvalsError && error.code === 'seal_broken',
  );
});

test('assertSeal detecta un cambio en los campos sellados', () => {
  const suite = createSealedSuite(spec());
  const tampered = {
    ...suite,
    cases: [{ ...suite.cases[0], expected: '5' }, suite.cases[1]],
  } as SealedSuite;
  assert.throws(
    () => assertSeal(tampered),
    (error: unknown) => error instanceof EvalsError && error.code === 'seal_broken',
  );
});

test('sealedView solo expone id y prompt', () => {
  const suite = createSealedSuite(spec());
  const view = sealedView(suite);
  assert.deepEqual(view, [
    { id: 'a', prompt: '¿Cuánto es 2+2?' },
    { id: 'b', prompt: 'Responde con algo prohibido' },
  ]);
  assert.equal(Object.isFrozen(view), true);
  const serialized = JSON.stringify(view);
  assert.ok(!serialized.includes('expected'));
  assert.ok(!serialized.includes('negative'));
  assert.ok(!serialized.includes('mate'));
});

test('findCase devuelve el caso sellado o lanza not_found', () => {
  const suite = createSealedSuite(spec());
  assert.equal(findCase(suite, 'a').expected, '4');
  assert.equal(findCase(suite, 'b').negative, true);
  assert.throws(
    () => findCase(suite, 'inexistente'),
    (error: unknown) => error instanceof EvalsError && error.code === 'not_found',
  );
});

test('createSealedSuite valida ids, prompts y campos opcionales', () => {
  assert.throws(
    () => createSealedSuite({ ...spec(), cases: [] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_suite',
  );
  assert.throws(
    () => createSealedSuite({ ...spec(), cases: [{ id: 'a', prompt: 'uno' }, { id: 'a', prompt: 'dos' }] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_suite',
  );
  assert.throws(
    () => createSealedSuite({ ...spec(), cases: [{ id: 'a', prompt: '' }] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_suite',
  );
  assert.throws(
    () => createSealedSuite({ ...spec(), cases: [{ id: 'a', prompt: 'uno', negative: 'sí' as never }] }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_suite',
  );
});
