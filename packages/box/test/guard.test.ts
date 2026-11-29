import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BoxError, BoxForbiddenWrite, guardRequest, isOverwritePath, pathOf } from '../src/index.ts';

describe('guardRequest', () => {
  it('bloquea DELETE en cualquier ruta con BoxForbiddenWrite', () => {
    for (const url of [
      'https://api.box.com/2.0/files/123',
      'https://api.box.com/2.0/files/123/versions/2',
      'https://api.box.com/2.0/folders/0',
    ]) {
      assert.throws(
        () => guardRequest('DELETE', url),
        (error: unknown) => error instanceof BoxForbiddenWrite
          && error.code === 'forbidden_write'
          && error.method === 'DELETE'
          && typeof error.path === 'string',
      );
    }
  });

  it('bloquea cualquier subida a /files/{id}/content', () => {
    const url = 'https://upload.box.com/api/2.0/files/123/content';
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.throws(() => guardRequest(method, url), BoxForbiddenWrite);
    }
  });

  it('permite la descarga GET /files/{id}/content', () => {
    assert.doesNotThrow(() => guardRequest('GET', 'https://api.box.com/2.0/files/123/content?version=2'));
    assert.doesNotThrow(() => guardRequest('HEAD', 'https://api.box.com/2.0/files/123/content'));
  });

  it('permite subir un archivo NUEVO a /files/content', () => {
    assert.doesNotThrow(() => guardRequest('POST', 'https://upload.box.com/api/2.0/files/content'));
    assert.equal(isOverwritePath('/api/2.0/files/content'), false);
    assert.equal(isOverwritePath('/api/2.0/files/123/content'), true);
  });

  it('ignora query y fragmento al detectar una sobrescritura', () => {
    assert.equal(isOverwritePath('/2.0/files/123/content/'), true);
    assert.equal(isOverwritePath('/2.0/files/123/content?x=1'), true);
    assert.equal(isOverwritePath('/2.0/files/123/content#x'), true);
    assert.equal(pathOf('https://api.box.com/2.0/files/123/content?x=1'), '/2.0/files/123/content');
  });

  it('bloquea la subida por gateway aunque lleve query string', () => {
    const url = 'https://api.sprites.dev/v1/gateway/box/conn-42/upload/files/123/content?x=1';
    assert.throws(() => guardRequest('POST', url), BoxForbiddenWrite);
    assert.doesNotThrow(() => guardRequest('POST', 'https://api.sprites.dev/v1/gateway/box/conn-42/upload/files/content'));
  });

  it('rechaza URLs inválidas con BoxError tipado', () => {
    assert.throws(() => guardRequest('GET', 'no es una url'), (error: unknown) =>
      error instanceof BoxError && error.code === 'invalid_option');
  });
});
