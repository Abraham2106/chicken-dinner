// Validación estricta: cada forma de FACTS.json mal formado se rechaza con
// ProofSiteError('invalid_facts') y una ruta que identifica el campo.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isProofSiteError } from '../src/errors.ts';
import type { JsonRecord } from '../src/validate.ts';
import { parseFacts, parseFactsJson } from '../src/validate.ts';
import { factsJsonFixture, validFactsFixture } from '../src/testing.ts';

function documentCopy(): JsonRecord {
  return JSON.parse(factsJsonFixture()) as JsonRecord;
}

function firstFact(doc: JsonRecord): JsonRecord {
  const facts = doc['facts'];
  assert.ok(Array.isArray(facts));
  const first = facts[0];
  assert.ok(first !== null && typeof first === 'object' && !Array.isArray(first));
  return first as JsonRecord;
}

function expectInvalid(name: string, value: unknown, path?: string): void {
  test(`rechaza ${name}`, () => {
    assert.throws(
      () => parseFacts(value),
      (error: unknown) => {
        assert.ok(isProofSiteError(error, 'invalid_facts'), `código inesperado: ${String(error)}`);
        assert.ok(error.message.length > 0);
        if (path !== undefined) assert.equal(error.path, path);
        return true;
      },
    );
  });
}

test('acepta un FACTS.json válido y conserva todos sus campos', () => {
  const parsed = parseFacts(validFactsFixture());
  assert.equal(parsed.schema, 1);
  assert.equal(parsed.facts.length, 6);
  assert.equal(parsed.limitations.length, 2);
  assert.equal(parsed.facts[1]?.status, 'fallido');
  assert.deepEqual(parsed.facts[1]?.failure, {
    expected: 'La suite termina con 0 fallos',
    observed: '2 tests fallidos: conector sin respuesta',
    reason: 'El gateway devolvió HTTP 503 durante la corrida',
  });
});

test('parseFactsJson acepta la representación en texto', () => {
  assert.deepEqual(parseFactsJson(factsJsonFixture()), parseFacts(validFactsFixture()));
});

test('canoniza fechas y ordena los presupuestos de cada hecho', () => {
  const doc = documentCopy();
  doc['asOf'] = '2026-11-27T11:00:00.5Z';
  firstFact(doc)['budgets'] = ['10m', '60s', '3m'];
  const parsed = parseFacts(doc);
  assert.equal(parsed.asOf, '2026-11-27T11:00:00.500Z');
  assert.deepEqual(parsed.facts[0]?.budgets, ['60s', '3m', '10m']);
});

test('acepta un FACTS.json sin hechos y sin limitaciones', () => {
  const parsed = parseFacts({ schema: 1, project: 'vacío honesto', asOf: '2026-11-27T00:00:00Z', facts: [] });
  assert.deepEqual(parsed.facts, []);
  assert.deepEqual(parsed.limitations, []);
});

test('rechaza texto que no es JSON', () => {
  assert.throws(
    () => parseFactsJson('{ no es json'),
    (error: unknown) => isProofSiteError(error, 'invalid_facts') && error.path === '$',
  );
});

expectInvalid('la raíz como arreglo', [], '$');
expectInvalid('la raíz como null', null, '$');
expectInvalid('la raíz como cadena', 'FACTS.json', '$');

{
  const doc = documentCopy();
  doc['extra'] = 1;
  expectInvalid('claves desconocidas en la raíz', doc, '$.extra');
}
{
  const doc = documentCopy();
  doc['schema'] = 2;
  expectInvalid('un schema distinto de 1', doc, '$.schema');
}
{
  const doc = documentCopy();
  doc['project'] = '   ';
  expectInvalid('un project vacío', doc, '$.project');
}
{
  const doc = documentCopy();
  doc['project'] = 'x'.repeat(201);
  expectInvalid('un project demasiado largo', doc, '$.project');
}
{
  const doc = documentCopy();
  doc['asOf'] = '2026-11-27T12:00:00';
  expectInvalid('una fecha sin Z', doc, '$.asOf');
}
{
  const doc = documentCopy();
  doc['asOf'] = '2026-02-30T12:00:00.000Z';
  expectInvalid('una fecha imposible', doc, '$.asOf');
}
{
  const doc = documentCopy();
  doc['facts'] = {};
  expectInvalid('facts que no es arreglo', doc, '$.facts');
}
{
  const doc = documentCopy();
  const fact = firstFact(doc);
  fact['id'] = 'ID-MAL';
  expectInvalid('un id con mayúsculas', doc, '$.facts[0].id');
}
{
  const doc = documentCopy();
  const facts = doc['facts'];
  assert.ok(Array.isArray(facts));
  facts.push({ ...(facts[0] as JsonRecord) });
  expectInvalid('ids repetidos', doc, '$.facts[6].id');
}
{
  const doc = documentCopy();
  firstFact(doc)['status'] = 'desconocido';
  expectInvalid('un status desconocido', doc, '$.facts[0].status');
}
{
  const doc = documentCopy();
  firstFact(doc)['budgets'] = [];
  expectInvalid('budgets vacío', doc, '$.facts[0].budgets');
}
{
  const doc = documentCopy();
  firstFact(doc)['budgets'] = ['60s', '60s'];
  expectInvalid('budgets repetidos', doc, '$.facts[0].budgets[1]');
}
{
  const doc = documentCopy();
  firstFact(doc)['budgets'] = ['1h'];
  expectInvalid('un presupuesto desconocido', doc, '$.facts[0].budgets[0]');
}
{
  const doc = documentCopy();
  firstFact(doc)['evidence'] = [];
  expectInvalid('un hecho verificado sin evidencia', doc, '$.facts[0].evidence');
}
{
  const doc = documentCopy();
  const failed = (doc['facts'] as JsonRecord[])[1];
  assert.ok(failed !== undefined);
  delete failed['failure'];
  expectInvalid('un fallo sin expected/observed/reason', doc, '$.facts[1].failure');
}
{
  const doc = documentCopy();
  firstFact(doc)['failure'] = { expected: 'a', observed: 'b', reason: 'c' };
  expectInvalid('un failure en un hecho verificado', doc, '$.facts[0].failure');
}
{
  const doc = documentCopy();
  const failed = (doc['facts'] as JsonRecord[])[1];
  assert.ok(failed !== undefined);
  const failure = failed['failure'] as JsonRecord;
  failure['secreto'] = 'no debe entrar';
  expectInvalid('claves desconocidas en failure', doc, '$.facts[1].failure.secreto');
}
{
  const doc = documentCopy();
  const evidence = (firstFact(doc)['evidence'] as JsonRecord[])[0];
  assert.ok(evidence !== undefined);
  evidence['token'] = 'no debe entrar';
  expectInvalid('claves desconocidas en evidence', doc, '$.facts[0].evidence[0].token');
}
{
  const doc = documentCopy();
  const evidence = (firstFact(doc)['evidence'] as JsonRecord[])[0];
  assert.ok(evidence !== undefined);
  evidence['observedAt'] = 'ayer';
  expectInvalid('una fecha de evidencia inválida', doc, '$.facts[0].evidence[0].observedAt');
}
{
  const doc = documentCopy();
  firstFact(doc)['claim'] = '   ';
  expectInvalid('una afirmación vacía', doc, '$.facts[0].claim');
}
{
  const doc = documentCopy();
  firstFact(doc)['claim'] = 'salto\u0000de control';
  expectInvalid('caracteres de control en la afirmación', doc, '$.facts[0].claim');
}
{
  const doc = documentCopy();
  doc['limitations'] = 'no es arreglo';
  expectInvalid('limitations que no es arreglo', doc, '$.limitations');
}
{
  const doc = documentCopy();
  doc['limitations'] = [''];
  expectInvalid('una limitación vacía', doc, '$.limitations[0]');
}
{
  const doc = documentCopy();
  (doc['facts'] as unknown[])[0] = 'no es objeto';
  expectInvalid('un hecho que no es objeto', doc, '$.facts[0]');
}
{
  const doc = documentCopy();
  const failed = (doc['facts'] as JsonRecord[])[4];
  assert.ok(failed !== undefined);
  (failed['failure'] as JsonRecord)['observed'] = '';
  expectInvalid('un observado vacío', doc, '$.facts[4].failure.observed');
}
{
  const doc = documentCopy();
  firstFact(doc)['claim'] = 'x'.repeat(1001);
  expectInvalid('una afirmación demasiado larga', doc, '$.facts[0].claim');
}
