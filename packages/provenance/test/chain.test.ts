import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendCardChain,
  assertValidChain,
  chainFromCards,
  chainHashes,
  chainHead,
  hashChainEntry,
  makeChainEntry,
  parseChainNdjson,
  renderChainNdjson,
  renderChainText,
  verifyChain,
  type ChainEntry,
} from '../src/chain.ts';
import { isProvenanceError } from '../src/errors.ts';
import { makeCard } from '../src/testing.ts';

const CARDS = [
  makeCard({ source: { id: 'doc-1', sha1: 'a'.repeat(40), location: 'docs/uno.md' } }),
  makeCard({ source: { id: 'doc-2', sha1: 'b'.repeat(40), location: 'docs/dos.md' } }),
  makeCard({ source: { id: 'doc-3', sha1: 'c'.repeat(40), location: 'docs/tres.md' } }),
];

function entryWithChangedCard(entries: readonly ChainEntry[], index: number): ChainEntry {
  const entry = entries[index];
  if (entry === undefined) throw new Error('entrada inexistente');
  return {
    ...entry,
    card: { ...entry.card, source: { ...entry.card.source, id: `${entry.card.source.id}-editado` } },
  };
}

describe('chain: registro encadenado', () => {
  it('la primera entrada usa GENESIS como eslabón anterior', () => {
    const first = makeChainEntry(0, null, CARDS[0] as (typeof CARDS)[number]);
    assert.equal(first.previous, null);
    assert.equal(first.hash.length, 40);
    assert.equal(first.hash, hashChainEntry(0, null, CARDS[0] as (typeof CARDS)[number]));
    assert.equal(hashChainEntry(0, null, CARDS[0] as (typeof CARDS)[number]), first.hash);
    assert.notEqual(first.hash, hashChainEntry(0, null, CARDS[1] as (typeof CARDS)[number]));
  });

  it('cada entrada apunta al hash de la anterior y la cadena se verifica', () => {
    const entries = chainFromCards(CARDS);
    assert.deepEqual(
      entries.map((entry) => entry.index),
      [0, 1, 2],
    );
    assert.equal(entries[1]?.previous, entries[0]?.hash);
    assert.equal(entries[2]?.previous, entries[1]?.hash);
    assert.deepEqual(verifyChain(entries), { ok: true, checked: 3, problem: null });
    assert.doesNotThrow(() => assertValidChain(entries));
    assert.equal(chainHead(entries)?.card.source.id, 'doc-3');
    assert.deepEqual([...chainHashes(entries)], entries.map((entry) => entry.hash));
  });

  it('appendCardChain no muta la cadena original', () => {
    const first = chainFromCards(CARDS.slice(0, 1));
    const second = appendCardChain(first, CARDS[1] as (typeof CARDS)[number]);
    assert.equal(first.length, 1);
    assert.equal(second.length, 2);
    assert.equal(second[1]?.previous, first[0]?.hash);
  });

  it('rechaza índices y eslabones anteriores inválidos', () => {
    const card = CARDS[0] as (typeof CARDS)[number];
    assert.throws(() => hashChainEntry(-1, null, card), (e: unknown) => isProvenanceError(e, 'invalid_chain'));
    assert.throws(() => hashChainEntry(1.5, null, card), (e: unknown) => isProvenanceError(e, 'invalid_chain'));
    assert.throws(() => hashChainEntry(0, 'corto', card), (e: unknown) => isProvenanceError(e, 'invalid_chain'));
  });

  it('detecta edición, reordenación, índice roto y eslabón falso sin lanzar en verifyChain', () => {
    const entries = chainFromCards(CARDS);

    const edited = [...entries];
    edited[1] = entryWithChangedCard(entries, 1);
    const editedAudit = verifyChain(edited);
    assert.equal(editedAudit.ok, false);
    assert.equal(editedAudit.checked, 1);
    assert.match(editedAudit.problem ?? '', /hash/);
    assert.throws(() => assertValidChain(edited), (e: unknown) => isProvenanceError(e, 'invalid_chain'));

    const reordered = [entries[1] as ChainEntry, entries[0] as ChainEntry, entries[2] as ChainEntry];
    assert.equal(verifyChain(reordered).ok, false);

    const wrongIndex = entries.map((entry, i) => (i === 2 ? { ...entry, index: 7 } : entry));
    assert.equal(verifyChain(wrongIndex).problem, 'índice fuera de secuencia');

    const wrongLink = entries.map((entry, i) => (i === 1 ? { ...entry, previous: 'f'.repeat(40) } : entry));
    assert.equal(verifyChain(wrongLink).problem, 'el eslabón anterior no coincide');
  });
});

describe('chain: serialización estricta', () => {
  it('NDJSON hace round trip y conserva los hashes', () => {
    const entries = chainFromCards(CARDS);
    const text = renderChainNdjson(entries);
    assert.equal(text.split('\n').filter((line) => line.length > 0).length, 3);
    assert.deepEqual(parseChainNdjson(text), entries);
    assert.deepEqual(verifyChain(parseChainNdjson(text)), { ok: true, checked: 3, problem: null });
  });

  it('una cadena vacía se serializa como texto vacío', () => {
    assert.equal(renderChainNdjson([]), '');
    assert.deepEqual(parseChainNdjson(''), []);
  });

  it('rechaza línea malformada, clave extra, índice cambiado y tarjeta editada', () => {
    const good = renderChainNdjson(chainFromCards(CARDS.slice(0, 2)));
    assert.throws(() => parseChainNdjson('{no es json'), (e: unknown) => isProvenanceError(e, 'invalid_chain'));

    const withExtra = JSON.parse((good.split('\n')[0] ?? '')) as Record<string, unknown>;
    withExtra['extra'] = 'no debería estar';
    assert.throws(
      () => parseChainNdjson(`${JSON.stringify(withExtra)}\n`),
      (e: unknown) => isProvenanceError(e, 'invalid_chain') && /campos ausentes o desconocidos/.test(e.message),
    );

    const lines = good.split('\n').filter((line) => line.length > 0);
    const first = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    first['index'] = 5;
    assert.throws(() => parseChainNdjson(`${JSON.stringify(first)}\n${lines[1] ?? ''}\n`), (e: unknown) => isProvenanceError(e, 'invalid_chain'));

    const tampered = JSON.parse(lines[1] ?? '') as Record<string, unknown>;
    const card = tampered['card'] as { source: { id: string } };
    card.source.id = 'editado';
    assert.throws(
      () => parseChainNdjson(`${lines[0] ?? ''}\n${JSON.stringify(tampered)}\n`),
      (e: unknown) => isProvenanceError(e, 'invalid_chain'),
    );
  });

  it('renderChainText describe la integridad y la cabecera', () => {
    const entries = chainFromCards(CARDS.slice(0, 2));
    const text = renderChainText(entries);
    assert.match(text, /Entradas: 2/);
    assert.match(text, /Integridad: correcta/);
    assert.match(text, new RegExp(`Cabecera: ${entries[1]?.hash ?? 'nunca'}`));
    assert.match(text, /0: doc-1/);
    assert.match(renderChainText([entryWithChangedCard(entries, 0)]), /Integridad: rota/);
  });
});
