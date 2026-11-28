import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CheckpointError, computeUnifiedDiff, splitLines } from '../src/index.ts';

test('splitLines conserva la marca de salto final', () => {
  assert.deepEqual(splitLines('a\nb\n'), { lines: ['a', 'b'], finalNewline: true });
  assert.deepEqual(splitLines('a\nb'), { lines: ['a', 'b'], finalNewline: false });
  assert.deepEqual(splitLines(''), { lines: [], finalNewline: true });
});

test('diff reemplazo con contexto', () => {
  const diff = computeUnifiedDiff({
    oldPath: '/.sprite/checkpoints/v2/app.conf',
    newPath: '/app.conf',
    oldText: 'uno\ndos\ntres\ncuatro\n',
    newText: 'uno\ndos\nTRES\ncuatro\n',
    context: 1,
  });
  assert.equal(diff.hunks.length, 1);
  assert.equal(diff.hunks[0]?.header, '@@ -2,2 +2,2 @@');
  assert.equal(diff.hunks[0]?.lines[1]?.kind, 'remove');
  assert.equal(diff.hunks[0]?.lines[2]?.kind, 'add');
  assert.match(diff.text, /\+TRES/);
});

test('diff de inserción al inicio usa rango cero', () => {
  const diff = computeUnifiedDiff({
    oldPath: 'old', newPath: 'new', oldText: 'b\n', newText: 'a\nb\n',
  });
  assert.equal(diff.hunks[0]?.header, '@@ -0,0 +1 @@');
  assert.match(diff.text, /\+a/);
});

test('diff de borrado usa rango cero en el archivo nuevo', () => {
  const diff = computeUnifiedDiff({
    oldPath: 'old', newPath: 'new', oldText: 'a\nb\n', newText: 'b\n',
  });
  assert.equal(diff.hunks[0]?.header, '@@ -1 +0,0 @@');
  assert.match(diff.text, /-a/);
});

test('archivos iguales producen diff vacío', () => {
  const diff = computeUnifiedDiff({ oldPath: 'a', newPath: 'b', oldText: 'x\ny\n', newText: 'x\ny\n' });
  assert.equal(diff.text, '');
  assert.deepEqual(diff.hunks, []);
});

test('marca falta de salto final', () => {
  const diff = computeUnifiedDiff({ oldPath: 'a', newPath: 'b', oldText: 'x', newText: 'y' });
  assert.match(diff.text, /\\ No newline at end of file/);
});

test('cambios lejanos generan hunks separados', () => {
  const oldText = Array.from({ length: 20 }, (_value, index) => `linea-${index}`).join('\n') + '\n';
  const newText = oldText.replace('linea-0', 'LINEA-0').replace('linea-19', 'LINEA-19');
  const diff = computeUnifiedDiff({ oldPath: 'a', newPath: 'b', oldText, newText, context: 1 });
  assert.equal(diff.hunks.length, 2);
});

test('diff binario y archivos grandes fallan con error tipado', () => {
  assert.throws(
    () => computeUnifiedDiff({ oldPath: 'a', newPath: 'b', oldText: 'a\0b', newText: 'x' }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'binary',
  );
  assert.throws(
    () => computeUnifiedDiff({ oldPath: 'a', newPath: 'b', oldText: 'x', newText: 'y', maxLines: 0 }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'too_large',
  );
});
