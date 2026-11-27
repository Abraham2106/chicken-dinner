import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compileGlob, globMatch } from '../src/glob.ts';

describe('glob: literales y comodines', () => {
  it('coincide solo con el texto exacto', () => {
    assert.equal(globMatch('abc', 'abc'), true);
    assert.equal(globMatch('abc', 'abcd'), false);
    assert.equal(globMatch('abc', 'ab'), false);
    assert.equal(globMatch('abc', ''), false);
  });

  it('el patrón vacío solo coincide con el texto vacío', () => {
    assert.equal(globMatch('', ''), true);
    assert.equal(globMatch('', 'x'), false);
  });

  it('* cubre cualquier secuencia, incluido el vacío', () => {
    assert.equal(globMatch('gpt-*', 'gpt-4o'), true);
    assert.equal(globMatch('gpt-*', 'gpt-'), true);
    assert.equal(globMatch('gpt-*', 'claude'), false);
    assert.equal(globMatch('*', ''), true);
    assert.equal(globMatch('*ing', 'testing'), true);
    assert.equal(globMatch('*x*', 'abxcd'), true);
    assert.equal(globMatch('*x*', 'abcd'), false);
  });

  it('sin separador, * cruza barras (las URL se cubren con un solo patrón)', () => {
    assert.equal(globMatch('https://api.x.com/*', 'https://api.x.com/a/b/c'), true);
    assert.equal(globMatch('https://api.x.com/*', 'https://api.y.com/a'), false);
  });

  it('? cubre exactamente un carácter', () => {
    assert.equal(globMatch('a?c', 'abc'), true);
    assert.equal(globMatch('a?c', 'ac'), false);
    assert.equal(globMatch('a?c', 'abbc'), false);
  });

  it('trata los metacaracteres de regex como literales', () => {
    assert.equal(globMatch('a.b(c)+[d]', 'a.b(c)+[d]'), true);
    assert.equal(globMatch('a.b', 'axb'), false);
    assert.equal(globMatch('a+b', 'aab'), false);
    assert.equal(globMatch('$^{}|\\', '$^{}|\\'), true);
  });

  it('distingue mayúsculas salvo que se pida lo contrario', () => {
    assert.equal(globMatch('ABC*', 'abcdef'), false);
    assert.equal(compileGlob('ABC*', { caseInsensitive: true })('abcdef'), true);
  });

  it('cuenta puntos de código (un emoji es un carácter)', () => {
    assert.equal(globMatch('?', '€'), true);
    assert.equal(globMatch('??', '€'), false);
    assert.equal(globMatch('?', '😀'), true);
  });

  it('compileGlob devuelve un matcher reutilizable', () => {
    const m = compileGlob('user-?');
    assert.deepEqual(['user-1', 'user-2', 'user-10'].map(m), [true, true, false]);
  });

  it('no tiene explosión combinatoria con muchos comodines', () => {
    const pattern = '*a'.repeat(30);
    const text = `${'a'.repeat(5000)}b`;
    const started = Date.now();
    assert.equal(globMatch(pattern, text), false);
    assert.ok(Date.now() - started < 2000, 'la coincidencia debe ser polinómica');
  });
});

describe('glob con separador (hosts)', () => {
  const host = { separator: '.' };

  it('* no cruza el separador', () => {
    assert.equal(globMatch('*.example.com', 'a.example.com', host), true);
    assert.equal(globMatch('*.example.com', 'a.b.example.com', host), false);
    assert.equal(globMatch('*.example.com', 'example.com', host), false);
  });

  it('** cruza el separador', () => {
    assert.equal(globMatch('**.example.com', 'a.b.example.com', host), true);
    assert.equal(globMatch('**.example.com', 'example.com', host), false);
  });

  it('? no coincide con el separador', () => {
    assert.equal(globMatch('api?.x', 'api1.x', host), true);
    assert.equal(globMatch('api?.x', 'api.x', host), false);
  });

  it('* dentro de una etiqueta', () => {
    assert.equal(globMatch('a*.example.com', 'ab.example.com', host), true);
    assert.equal(globMatch('a*.example.com', 'a.b.example.com', host), false);
  });

  it('** solo también cubre la barra cuando no hay separador', () => {
    assert.equal(globMatch('**', 'a.b', host), true);
    assert.equal(globMatch('**', 'a.b'), true);
  });
});
