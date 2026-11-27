// Firma AWS Signature Version 4 implementada a mano con node:crypto.
// Referencia oficial: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv4.html
// y https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html
//
// Pasos (SigV4 canónico):
//  1. CanonicalRequest = método \n URI canónica \n query canónica \n headers canónicos \n
//     lista de headers firmados \n hash del payload.
//  2. StringToSign = "AWS4-HMAC-SHA256" \n fecha ISO \n scope \n sha256(CanonicalRequest).
//  3. kSigning = HMAC chain: "AWS4"+secret -> fecha -> región -> servicio -> "aws4_request".
//  4. Signature = hex(HMAC(kSigning, StringToSign)).

import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | undefined;
}

export interface SigningScope {
  region: string;
  service: string;
}

export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

// Codificación RFC 3986 requerida por SigV4: solo A-Z a-z 0-9 - _ . ~ sin codificar.
// Con encodeSlash=false el "/" se deja tal cual (rutas de objeto).
export function uriEncode(value: string, encodeSlash: boolean): string {
  let out = '';
  for (const byte of Buffer.from(value, 'utf8')) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-_.~]/.test(c)) out += c;
    else if (c === '/' && !encodeSlash) out += c;
    else out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

export function amzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

// Ruta canónica: cada segmento codificado, "/" separadores intactos.
export function canonicalPath(pathname: string): string {
  if (pathname === '' ) return '/';
  return pathname
    .split('/')
    .map((seg) => uriEncode(decodeURIComponentSafe(seg), true))
    .join('/');
}

function decodeURIComponentSafe(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

// Query canónica: pares codificados, ordenados por nombre y luego por valor.
export function canonicalQuery(params: ReadonlyArray<readonly [string, string]>): string {
  return params
    .map(([k, v]) => [uriEncode(k, true), uriEncode(v, true)] as const)
    .sort(([ak, av], [bk, bv]) => (ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

// Headers canónicos: nombre en minúscula, valor con espacios colapsados, orden alfabético.
export function canonicalHeaders(headers: Readonly<Record<string, string>>): { canonical: string; signed: string } {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    canonical: entries.map(([k, v]) => `${k}:${v}\n`).join(''),
    signed: entries.map(([k]) => k).join(';'),
  };
}

export interface SignInput {
  method: string;
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  credentials: AwsCredentials;
  scope: SigningScope;
  date: Date;
}

export interface SignedHeaders {
  authorization: string;
  amzDate: string;
  payloadHash: string;
  securityToken: string | undefined;
}

function signingKey(secret: string, dateStamp: string, scope: SigningScope): Buffer {
  const kDate = hmac('AWS4' + secret, dateStamp);
  const kRegion = hmac(kDate, scope.region);
  const kService = hmac(kRegion, scope.service);
  return hmac(kService, 'aws4_request');
}

// Firma una petición con el header Authorization. Devuelve los headers que deben
// añadirse (x-amz-date, x-amz-content-sha256, x-amz-security-token y Authorization).
export function signHeaderRequest(input: SignInput): SignedHeaders {
  const { amzDate: amz, dateStamp } = amzDate(input.date);
  const host = input.url.host;
  const headers: Record<string, string> = {
    ...input.headers,
    host,
    'x-amz-date': amz,
    'x-amz-content-sha256': input.payloadHash,
  };
  if (input.credentials.sessionToken !== undefined) {
    headers['x-amz-security-token'] = input.credentials.sessionToken;
  }
  const query = [...input.url.searchParams.entries()];
  const { canonical: canonHeaders, signed } = canonicalHeaders(headers);
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPath(input.url.pathname),
    canonicalQuery(query),
    canonHeaders,
    signed,
    input.payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${input.scope.region}/${input.scope.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(input.credentials.secretAccessKey, dateStamp, input.scope), stringToSign)
    .toString('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
  return {
    authorization,
    amzDate: amz,
    payloadHash: input.payloadHash,
    securityToken: input.credentials.sessionToken,
  };
}

export interface PresignInput {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  url: URL;
  credentials: AwsCredentials;
  scope: SigningScope;
  date: Date;
  expiresInSeconds: number;
  // Headers que el cliente enviará y que deben firmarse. Por defecto solo host.
  signedHeaders?: Record<string, string>;
}

// Genera una URL prefirmada (query string auth). El payload va como UNSIGNED-PAYLOAD.
export function presignUrl(input: PresignInput): URL {
  if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 1 || input.expiresInSeconds > 604800) {
    throw new RangeError('expiresInSeconds debe estar entre 1 y 604800 (7 días)');
  }
  const { amzDate: amz, dateStamp } = amzDate(input.date);
  const scope = `${dateStamp}/${input.scope.region}/${input.scope.service}/aws4_request`;
  const url = new URL(input.url.toString());
  const params: Array<[string, string]> = [...url.searchParams.entries()].filter(
    ([k]) => !k.startsWith('X-Amz-'),
  );
  params.push(['X-Amz-Algorithm', 'AWS4-HMAC-SHA256']);
  params.push(['X-Amz-Credential', `${input.credentials.accessKeyId}/${scope}`]);
  params.push(['X-Amz-Date', amz]);
  params.push(['X-Amz-Expires', String(input.expiresInSeconds)]);
  if (input.credentials.sessionToken !== undefined) {
    params.push(['X-Amz-Security-Token', input.credentials.sessionToken]);
  }
  const headers: Record<string, string> = { host: url.host, ...(input.signedHeaders ?? {}) };
  const { canonical: canonHeaders, signed } = canonicalHeaders(headers);
  params.push(['X-Amz-SignedHeaders', signed]);
  const canonicalRequest = [
    input.method,
    canonicalPath(url.pathname),
    canonicalQuery(params),
    canonHeaders,
    signed,
    UNSIGNED_PAYLOAD,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(input.credentials.secretAccessKey, dateStamp, input.scope), stringToSign)
    .toString('hex');
  params.push(['X-Amz-Signature', signature]);
  url.search = canonicalQuery(params);
  return url;
}
