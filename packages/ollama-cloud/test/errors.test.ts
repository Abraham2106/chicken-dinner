import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiErrorMessage, errorCodeForStatus, errorFromResponse, isOllamaError } from '../src/errors.ts';

test('mapeo de estados documentados', () => {
  assert.equal(errorCodeForStatus(400), 'invalid_request');
  assert.equal(errorCodeForStatus(401), 'auth');
  assert.equal(errorCodeForStatus(403), 'auth');
  assert.equal(errorCodeForStatus(404), 'not_found');
  assert.equal(errorCodeForStatus(429), 'rate_limited');
  assert.equal(errorCodeForStatus(502), 'server');
  assert.equal(errorCodeForStatus(418), 'protocol');
});

test('mensajes de error nativos y de OpenAI se extraen sin filtrar el token', () => {
  assert.equal(apiErrorMessage('{"error":"modelo no encontrado"}'), 'modelo no encontrado');
  assert.equal(apiErrorMessage('{"error":{"message":"límite alcanzado"}}'), 'límite alcanzado');
  assert.equal(apiErrorMessage('cualquier cosa'), undefined);
  const error = errorFromResponse(401, '{"error":"clave inválida"}');
  assert.ok(isOllamaError(error, 'auth'));
  assert.equal(error.status, 401);
  assert.match(error.message, /clave inválida/);
  assert.doesNotMatch(error.stack ?? '', /Authorization|Bearer/);
});
