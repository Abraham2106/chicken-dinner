// Verifica la firma SigV4 contra los ejemplos oficiales de AWS:
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_SHA256,
  amzDate,
  canonicalHeaders,
  canonicalPath,
  canonicalQuery,
  presignUrl,
  sha256Hex,
  signHeaderRequest,
  uriEncode,
  type AwsCredentials,
} from '../src/sigv4.ts';

// Credenciales de ejemplo publicadas en la documentación oficial de AWS (no son secretos reales).
const creds: AwsCredentials = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
const scope = { region: 'us-east-1', service: 's3' };
const date = new Date('2013-05-24T00:00:00Z');

describe('sigv4 ejemplos oficiales de AWS', () => {
  it('GET Object con Range produce la firma documentada', () => {
    const signed = signHeaderRequest({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { range: 'bytes=0-9' },
      payloadHash: EMPTY_SHA256,
      credentials: creds,
      scope,
      date,
    });
    assert.equal(
      signed.authorization,
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
    assert.equal(signed.amzDate, '20130524T000000Z');
    assert.equal(signed.payloadHash, EMPTY_SHA256);
  });

  it('URL prefirmada de GET con expiración de 86400 s produce la firma documentada', () => {
    const url = presignUrl({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      credentials: creds,
      scope,
      date,
      expiresInSeconds: 86400,
    });
    assert.equal(url.searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
    assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
    assert.equal(url.searchParams.get('X-Amz-Credential'), 'AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '86400');
    assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host');
  });

  it('el payload vacío tiene el hash SHA-256 documentado', () => {
    assert.equal(sha256Hex(''), EMPTY_SHA256);
  });
});

describe('sigv4 codificación canónica', () => {
  it('uriEncode deja sin codificar solo A-Za-z0-9-_.~', () => {
    assert.equal(uriEncode('a-b_c.d~e', true), 'a-b_c.d~e');
    assert.equal(uriEncode('a b/c', true), 'a%20b%2Fc');
    assert.equal(uriEncode('a b/c', false), 'a%20b/c');
    assert.equal(uriEncode('ñ', true), '%C3%B1');
    assert.equal(uriEncode('*!()\'', true), '%2A%21%28%29%27');
  });

  it('canonicalPath codifica cada segmento una sola vez', () => {
    assert.equal(canonicalPath('/bucket/a%20b/c'), '/bucket/a%20b/c');
    assert.equal(canonicalPath('/bucket/a b/c'), '/bucket/a%20b/c');
    assert.equal(canonicalPath(''), '/');
  });

  it('canonicalQuery ordena por nombre codificado y luego por valor', () => {
    const q = canonicalQuery([
      ['prefix', 'a/b'],
      ['list-type', '2'],
      ['x', 'z'],
      ['x', 'a'],
    ]);
    assert.equal(q, 'list-type=2&prefix=a%2Fb&x=a&x=z');
  });

  it('canonicalHeaders normaliza nombre, colapsa espacios y ordena', () => {
    const h = canonicalHeaders({ 'X-Amz-Date': '20130524T000000Z', Host: ' example.com  ', 'x-custom': 'a   b' });
    assert.equal(h.signed, 'host;x-amz-date;x-custom');
    assert.equal(h.canonical, 'host:example.com\nx-amz-date:20130524T000000Z\nx-custom:a b\n');
  });

  it('amzDate produce el formato ISO básico', () => {
    assert.deepEqual(amzDate(new Date('2024-02-03T04:05:06.789Z')), {
      amzDate: '20240203T040506Z',
      dateStamp: '20240203',
    });
  });
});

describe('sigv4 variantes de firma', () => {
  it('el token de sesión entra en headers firmados y en la firma', () => {
    const withToken = signHeaderRequest({
      method: 'PUT',
      url: new URL('https://bucket.s3.amazonaws.com/k'),
      headers: {},
      payloadHash: sha256Hex('hola'),
      credentials: { ...creds, sessionToken: 'TOKEN123' },
      scope,
      date,
    });
    const without = signHeaderRequest({
      method: 'PUT',
      url: new URL('https://bucket.s3.amazonaws.com/k'),
      headers: {},
      payloadHash: sha256Hex('hola'),
      credentials: creds,
      scope,
      date,
    });
    assert.equal(withToken.securityToken, 'TOKEN123');
    assert.equal(without.securityToken, undefined);
    assert.notEqual(withToken.authorization, without.authorization);
    assert.match(withToken.authorization, /x-amz-security-token/);
  });

  it('presignUrl rechaza expiraciones fuera de rango', () => {
    const base = { method: 'GET' as const, url: new URL('https://b.s3.amazonaws.com/k'), credentials: creds, scope, date };
    assert.throws(() => presignUrl({ ...base, expiresInSeconds: 0 }), RangeError);
    assert.throws(() => presignUrl({ ...base, expiresInSeconds: 604801 }), RangeError);
    assert.throws(() => presignUrl({ ...base, expiresInSeconds: 1.5 }), RangeError);
  });

  it('presignUrl reemplaza parámetros X-Amz previos en vez de duplicarlos', () => {
    const url = presignUrl({
      method: 'GET',
      url: new URL('https://b.s3.amazonaws.com/k?X-Amz-Expires=5&foo=1'),
      credentials: creds,
      scope,
      date,
      expiresInSeconds: 60,
    });
    assert.equal(url.searchParams.getAll('X-Amz-Expires').length, 1);
    assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
    assert.equal(url.searchParams.get('foo'), '1');
  });

  it('cambiar la clave secreta cambia la firma', () => {
    const a = presignUrl({ method: 'GET', url: new URL('https://b.s3.amazonaws.com/k'), credentials: creds, scope, date, expiresInSeconds: 60 });
    const b = presignUrl({
      method: 'GET',
      url: new URL('https://b.s3.amazonaws.com/k'),
      credentials: { ...creds, secretAccessKey: 'otra' },
      scope,
      date,
      expiresInSeconds: 60,
    });
    assert.notEqual(a.searchParams.get('X-Amz-Signature'), b.searchParams.get('X-Amz-Signature'));
  });
});
