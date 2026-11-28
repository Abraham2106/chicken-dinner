import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOllamaError } from '../src/errors.ts';
import {
  appendTurn,
  assertSamePrefix,
  createStablePrefix,
  prefixId,
  truncateWithNotice,
} from '../src/prefix.ts';
import type { ChatMessage } from '../src/types.ts';

const fixed: readonly ChatMessage[] = [
  { role: 'system', content: 'Eres un revisor. No cambies este texto.' },
  { role: 'user', content: 'Herramientas: leer, buscar.' },
];

test('prefijo estable: contenido fijo primero y novedades al final', () => {
  const prefix = createStablePrefix(fixed);
  const turn1 = appendTurn(prefix, { role: 'user', content: 'primera' });
  const turn2 = appendTurn(prefix, { role: 'user', content: 'primera' }, { role: 'assistant', content: 'ok' });
  assert.deepEqual(turn1.slice(0, 2), fixed);
  assert.deepEqual(turn2.slice(0, 2), fixed);
  assert.equal(turn2.length, 4);
  assert.equal(prefixId(prefix.messages), prefix.id);
  assert.equal(prefixId(turn1), prefixId(appendTurn(prefix, { role: 'user', content: 'primera' })));
  assert.notEqual(prefixId(turn1), prefixId(turn2));
});

test('deriva del prefijo se detecta antes de perder la caché KV', () => {
  const prefix = createStablePrefix(fixed);
  assertSamePrefix(prefix, prefix.id);
  const changed = createStablePrefix([
    { role: 'system', content: `Eres un revisor. Hoy ${new Date().toISOString()}` },
    ...fixed.slice(1),
  ]);
  assert.throws(
    () => assertSamePrefix(changed, prefix.id),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});

test('prefijo vacío o mensajes inválidos se rechazan', () => {
  assert.throws(() => createStablePrefix([]), (error: unknown) => isOllamaError(error, 'invalid_request'));
  assert.throws(
    () => createStablePrefix([{ role: 'user', content: 3 } as unknown as ChatMessage]),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});

test('recorte explícito informa de las líneas omitidas', () => {
  const text = Array.from({ length: 640 }, (_, i) => `línea ${i + 1}`).join('\n');
  const cut = truncateWithNotice(text, 100);
  assert.ok(cut.includes('líneas 1-100 de 640'));
  assert.ok(cut.startsWith('línea 1\n'));
  assert.equal(truncateWithNotice('corto', 100), 'corto');
  assert.throws(
    () => truncateWithNotice('x', 0),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});
