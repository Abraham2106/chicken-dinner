// Serialización canónica y deserialización: mismos bytes para el mismo relevo,
// independientemente del orden de claves; parseos fallidos siempre lanzan.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalJson,
  checksumHandoff,
  isHandoffError,
  nodeFsStore,
  parseHandoff,
  serializeHandoff,
} from '../src/index.ts';
import { fixtureHandoff } from '../src/testing.ts';
import type { Handoff } from '../src/index.ts';

describe('serialización y deserialización', () => {
  it('canonicalJson ordena claves y omite undefined', () => {
    assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
    assert.equal(canonicalJson({ a: undefined, b: 2 }), '{"b":2}');
    assert.equal(canonicalJson([3, { z: 'x' }]), '[3,{"z":"x"}]');
    assert.equal(canonicalJson(null), 'null');
    assert.equal(canonicalJson('ñ'), JSON.stringify('ñ'));
  });

  it('rechaza valores no serializables con invalid_handoff', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, () => 1, Symbol('x')]) {
      assert.throws(
        () => canonicalJson(value),
        (error: unknown) => isHandoffError(error, 'invalid_handoff'),
      );
    }
  });

  it('serializeHandoff termina en salto de línea y hace roundtrip sin pérdida', () => {
    const handoff = fixtureHandoff();
    const text = serializeHandoff(handoff);
    assert.ok(text.endsWith('\n'));
    assert.equal(text, `${canonicalJson(handoff)}\n`);
    assert.deepEqual(parseHandoff(text), handoff);
  });

  it('el checksum es estable frente al orden de claves y cambia con el contenido', () => {
    const handoff = fixtureHandoff();
    const reordered = Object.fromEntries(Object.entries(handoff).reverse()) as unknown as Handoff;
    const checksum = checksumHandoff(handoff);
    assert.match(checksum, /^[0-9a-f]{40}$/);
    assert.equal(checksumHandoff(reordered), checksum);
    const revised = fixtureHandoff({ objective: 'otro objetivo' });
    assert.notEqual(checksumHandoff(revised), checksum);
  });

  it('parseHandoff acepta whitespace circundante pero no datos inventados', () => {
    const handoff = fixtureHandoff();
    assert.deepEqual(parseHandoff(`\n ${serializeHandoff(handoff)} \n`), handoff);
    assert.throws(
      () => parseHandoff('[]'),
      (error: unknown) => isHandoffError(error, 'invalid_handoff'),
    );
  });

  it('el store fs escribe exactamente los bytes canónicos', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'handoff-codec-'));
    const store = nodeFsStore({ dir });
    try {
      const handoff = fixtureHandoff({ id: 'codec-1' });
      await store.write(handoff);
      const onDisk = await readFile(join(dir, 'codec-1.json'), 'utf8');
      assert.equal(onDisk, serializeHandoff(handoff));
      assert.deepEqual(await store.read('codec-1'), handoff);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('un archivo corrupto lanza parse, nunca un relevo vacío', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'handoff-codec-'));
    const store = nodeFsStore({ dir });
    try {
      await writeFile(join(dir, 'codec-roto.json'), '{', 'utf8');
      await assert.rejects(
        () => store.read('codec-roto'),
        (error: unknown) => isHandoffError(error, 'parse'),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
