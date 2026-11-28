// Obtención de fuentes con integridad verificada por sha1. Un fallo de red o
// HTTP se propaga como error tipado: nunca se devuelve una fuente vacía ni el
// sha1 de una cadena vacía.
// Fuente oficial consultada: https://nodejs.org/api/crypto.html

import { createHash } from 'node:crypto';
import { CuratedMemoryError } from './errors.ts';
import { assertValidSha1 } from './schema.ts';
import { assertHttpSuccess, buildSourceRequest, fetchTransport, header } from './transport.ts';
import type { HttpTransport, SourceAuth } from './transport.ts';

export interface FetchedSource {
  readonly id: string;
  readonly sha1: string;
  readonly bytes: Uint8Array;
  readonly contentType?: string;
}

export function sha1Hex(bytes: Uint8Array): string {
  return createHash('sha1').update(bytes).digest('hex');
}

export async function fetchSource(input: {
  readonly id: string;
  readonly path: string;
  readonly auth: SourceAuth;
  readonly transport?: HttpTransport;
  readonly allowLocalToken?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}): Promise<FetchedSource> {
  if (typeof input.id !== 'string' || input.id.trim().length === 0) {
    throw new CuratedMemoryError('invalid_option', 'el id de la fuente no puede estar vacío');
  }
  const request = buildSourceRequest({
    auth: input.auth,
    path: input.path,
    allowLocalToken: input.allowLocalToken,
    headers: input.headers,
  });
  const transport = input.transport ?? fetchTransport;
  const response = await transport(request);
  assertHttpSuccess(response, `fuente ${input.id}`);
  const bytes = response.body;
  const sha1 = sha1Hex(bytes);
  assertValidSha1(sha1);
  const contentType = header(response.headers, 'content-type');
  if (contentType === undefined) {
    return { id: input.id, sha1, bytes };
  }
  return { id: input.id, sha1, bytes, contentType };
}
