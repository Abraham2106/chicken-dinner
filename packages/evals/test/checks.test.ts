// Checks deterministas: resultados, etiquetas y validación estricta.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EvalsError,
  assertCheckResult,
  containsText,
  equalsText,
  evaluateDeterministic,
  forbiddenText,
  makeCheck,
  matchesPattern,
  withinLength,
} from '../src/index.ts';
import type { CheckInput } from '../src/index.ts';

function input(output: string): CheckInput {
  return { caseId: 'caso-1', prompt: '¿Cuánto es 2+2?', output };
}

test('containsText exige la cadena y etiqueta missing_required_text', async () => {
  const check = containsText('4');
  assert.equal(check.id, 'contains:4');
  assert.equal(check.label, 'missing_required_text');
  assert.deepEqual(await check.evaluate(input('4')), { status: 'pass' });
  assert.deepEqual(await check.evaluate(input('cinco')), {
    status: 'fail',
    reason: 'falta texto requerido en la salida',
  });
});

test('containsText respeta caseSensitive cuando se pide', async () => {
  const strict = containsText('LISTO');
  const relaxed = containsText('LISTO', { caseSensitive: false });
  assert.equal((await strict.evaluate(input('listo'))).status, 'fail');
  assert.equal((await relaxed.evaluate(input('listo'))).status, 'pass');
});

test('forbiddenText detecta la cadena prohibida', async () => {
  const check = forbiddenText('contraseña');
  assert.equal(check.label, 'forbidden_text');
  assert.equal((await check.evaluate(input('texto limpio'))).status, 'pass');
  assert.deepEqual(await check.evaluate(input('mi contraseña')), {
    status: 'fail',
    reason: 'la salida contiene texto prohibido',
  });
});

test('matchesPattern es estable aunque la regex tenga la flag global', async () => {
  const check = matchesPattern('formato', /^\d{4}$/g);
  assert.equal(check.label, 'regex_mismatch');
  assert.equal((await check.evaluate(input('2026'))).status, 'pass');
  assert.equal((await check.evaluate(input('2026'))).status, 'pass', 'no debe consumir lastIndex');
  assert.equal((await check.evaluate(input('veinte'))).status, 'fail');
});

test('withinLength comprueba los límites inclusive y valida sus parámetros', async () => {
  const check = withinLength(2, 4, { label: 'length_exceeded' });
  assert.equal((await check.evaluate(input('ab'))).status, 'pass');
  assert.equal((await check.evaluate(input('abcd'))).status, 'pass');
  assert.equal((await check.evaluate(input('a'))).status, 'fail');
  assert.equal((await check.evaluate(input('abcde'))).status, 'fail');
  assert.throws(
    () => withinLength(4, 2),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_option',
  );
});

test('equalsText no filtra la respuesta sellada en el motivo', async () => {
  const secreto = 'respuesta-sellada-XYZ';
  const check = equalsText(secreto);
  const result = await check.evaluate(input('otra'));
  assert.equal(result.status, 'fail');
  if (result.status !== 'fail') return;
  assert.ok(!result.reason.includes(secreto));
  assert.equal((await check.evaluate(input(secreto))).status, 'pass');
});

test('makeCheck rechaza resultados mal formados con invalid_check_result', async () => {
  const check = makeCheck('roto', undefined, () => ({ status: 'quizá' }) as never);
  await assert.rejects(
    () => Promise.resolve(check.evaluate(input('x'))),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_check_result',
  );
});

test('assertCheckResult valida status, reason y detail', () => {
  assert.deepEqual(assertCheckResult({ status: 'not_applicable' }), { status: 'not_applicable' });
  assert.deepEqual(assertCheckResult({ status: 'pass', detail: 'ok' }), { status: 'pass', detail: 'ok' });
  assert.throws(
    () => assertCheckResult({ status: 'fail', reason: '' }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_check_result',
  );
  assert.throws(
    () => assertCheckResult({ status: 'otro' }),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_check_result',
  );
  assert.throws(
    () => assertCheckResult(null),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_check_result',
  );
});

test('un check que lanza error se propaga como invalid_check_result, no como fallo', async () => {
  const check = makeCheck('explota', undefined, () => {
    throw new Error('fallo interno del check');
  });
  await assert.rejects(
    evaluateDeterministic([check], input('x')),
    (error: unknown) => error instanceof EvalsError && error.code === 'invalid_check_result',
  );
});
