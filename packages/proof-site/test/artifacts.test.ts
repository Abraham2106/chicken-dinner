// El generador de archivos espeja las rutas HTTP y produce byte a byte el
// mismo contenido que el servidor, dos veces seguidas.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { test } from 'node:test';
import { artifactPath, writeSiteArtifacts } from '../src/artifacts.ts';
import { isProofSiteError } from '../src/errors.ts';
import { buildSite } from '../src/site.ts';
import { validFactsFixture } from '../src/testing.ts';

test('artifactPath convierte cada ruta en un archivo predecible', () => {
  assert.equal(artifactPath('/'), 'index.html');
  assert.equal(artifactPath('/judge'), 'judge/index.html');
  assert.equal(artifactPath('/judge/60s'), 'judge/60s/index.html');
  assert.equal(artifactPath('/proof'), 'proof/index.html');
  assert.equal(artifactPath('/ESTADO.md'), 'ESTADO.md');
});

test('writeSiteArtifacts escribe las siete páginas con el contenido exacto', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'proof-site-artifacts-'));
  try {
    const written = await writeSiteArtifacts(validFactsFixture(), dir);
    const expected = [
      'index.html',
      join('judge', 'index.html'),
      join('judge', '60s', 'index.html'),
      join('judge', '3m', 'index.html'),
      join('judge', '10m', 'index.html'),
      join('proof', 'index.html'),
      'ESTADO.md',
    ];
    assert.deepEqual(written.map((path) => relative(dir, path)), expected);
    assert.deepEqual(written.map((path) => basename(path)), [
      'index.html', 'index.html', 'index.html', 'index.html', 'index.html', 'index.html', 'ESTADO.md',
    ]);
    for (const page of buildSite(validFactsFixture())) {
      const content = await readFile(join(dir, artifactPath(page.path)), 'utf8');
      assert.equal(content, page.body, `${page.path} no coincide con la respuesta HTTP`);
    }
    await writeSiteArtifacts(validFactsFixture(), dir);
    const estado = await readFile(join(dir, 'ESTADO.md'), 'utf8');
    assert.ok(estado.includes('- Estado general: **FALLIDO**'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writeSiteArtifacts rechaza un directorio vacío', async () => {
  await assert.rejects(
    writeSiteArtifacts(validFactsFixture(), ''),
    (error: unknown) => isProofSiteError(error, 'invalid_option'),
  );
});
