import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { XmlParseError, childText, childrenNamed, decodeEntities, parseXml } from '../src/xml.ts';

describe('parseXml', () => {
  it('parsea un ListBucketResult de ListObjectsV2', () => {
    const doc = parseXml(`<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>bucket</Name>
  <Prefix>photos/</Prefix>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>tok-2</NextContinuationToken>
  <Contents>
    <Key>photos/a.jpg</Key>
    <ETag>&quot;abc&quot;</ETag>
    <Size>12</Size>
  </Contents>
  <CommonPrefixes><Prefix>photos/2024/</Prefix></CommonPrefixes>
</ListBucketResult>`);
    assert.equal(doc.name, 'ListBucketResult');
    assert.equal(childText(doc, 'Name'), 'bucket');
    assert.equal(childText(doc, 'IsTruncated'), 'true');
    assert.equal(childText(doc, 'NextContinuationToken'), 'tok-2');
    const [contents] = childrenNamed(doc, 'Contents');
    assert.ok(contents);
    assert.equal(childText(contents, 'Key'), 'photos/a.jpg');
    assert.equal(childText(contents, 'ETag'), '"abc"');
    assert.equal(childText(contents, 'Size'), '12');
    assert.equal(childText(childrenNamed(doc, 'CommonPrefixes')[0]!, 'Prefix'), 'photos/2024/');
  });

  it('decodifica entidades una sola vez (no doble)', () => {
    const doc = parseXml('<K>&amp;lt;</K>');
    assert.equal(doc.text, '&lt;');
  });

  it('conserva espacios en los bordes del texto de una hoja', () => {
    const doc = parseXml('<Key>  a b  </Key>');
    assert.equal(doc.text, '  a b  ');
  });

  it('lee CDATA crudo sin decodificar entidades', () => {
    const doc = parseXml('<Msg><![CDATA[<b>&amp;</b>]]></Msg>');
    assert.equal(doc.text, '<b>&amp;</b>');
  });

  it('ignora comentarios, declaración y atributos', () => {
    const doc = parseXml('<?xml version="1.0"?><!-- c --><Root attr="x > y"><!-- otro --><A>1</A></Root>');
    assert.equal(doc.name, 'Root');
    assert.equal(childText(doc, 'A'), '1');
  });

  it('soporta entidades numéricas decimales y hexadecimales', () => {
    assert.equal(decodeEntities('&#65;&#x42;&#x1F600;'), 'AB\u{1F600}');
    assert.equal(decodeEntities('&unknown; &lt;'), '&unknown; <');
  });

  it('acepta elementos autocerrados', () => {
    const doc = parseXml('<R><Empty/><Full>x</Full></R>');
    assert.equal(childText(doc, 'Empty'), '');
    assert.equal(childText(doc, 'Full'), 'x');
  });

  it('rechaza etiquetas de cierre que no coinciden', () => {
    assert.throws(() => parseXml('<A><B></A>'), XmlParseError);
  });

  it('rechaza documentos sin cerrar', () => {
    assert.throws(() => parseXml('<A><B>'), XmlParseError);
    assert.throws(() => parseXml('<A><!-- roto'), XmlParseError);
    assert.throws(() => parseXml('<A attr="x'), XmlParseError);
  });

  it('rechaza documentos vacíos', () => {
    assert.throws(() => parseXml('   '), XmlParseError);
  });

  it('childrenNamed devuelve todos los hijos directos con ese nombre', () => {
    const doc = parseXml('<L><I>1</I><X/><I>2</I></L>');
    assert.deepEqual(childrenNamed(doc, 'I').map((n) => n.text), ['1', '2']);
    assert.equal(childText(doc, 'Missing'), undefined);
  });

  it('XmlParseError incluye la posición', () => {
    try {
      parseXml('<A></B>');
      assert.fail('debía lanzar');
    } catch (error) {
      assert.ok(error instanceof XmlParseError);
      assert.equal(error.position, 3);
    }
  });
});
