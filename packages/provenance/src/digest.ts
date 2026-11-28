// Digest y verificación de procedencia, sobre transporte HTTP inyectable.
// Referencias consultadas:
//  - Gateway de connectors de Sprites: https://docs.fly.io/sprites/concepts/connectors
//    URL: https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>
//    (sin cabecera Authorization: el gateway identifica al Sprite y adjunta la credencial)
//    Listado: https://api.sprites.dev/v1/gateway/list
//  - Pinecone (charla): https://www.youtube.com/watch?v=6EHK5AZwXeA
//  - Pinecone (guía): https://www.pinecone.io/compare/best-knowledge-engine-platforms/

import { createHash } from 'node:crypto';
import { assertValidProvenanceCard, assertValidSha1 } from './card.ts';
import { ProvenanceError } from './errors.ts';
import { requireOk } from './transport.ts';
import type { HttpTransport, RemoteEndpoint } from './transport.ts';
import type { ProvenanceCard } from './types.ts';

export function sha1Hex(bytes: Uint8Array): string {
  return createHash('sha1').update(bytes).digest('hex');
}

export function encodeSourcePath(path: string): string {
  const encoded = path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  if (encoded.length === 0) throw new ProvenanceError('invalid_option', 'la ruta de origen está vacía');
  return encoded;
}

export async function fetchSourceDigest(options: {
  readonly transport: HttpTransport;
  readonly endpoint: RemoteEndpoint;
  readonly path: string;
}): Promise<string> {
  const url = `${options.endpoint.baseUrl}/${encodeSourcePath(options.path)}`;
  const response = await options.transport({
    method: 'GET',
    url,
    headers: { ...options.endpoint.headers },
  });
  const ok = requireOk(response, `digest de ${options.path}`);
  return sha1Hex(Buffer.from(ok.body, 'utf8'));
}

export function assertCardMatchesDigest(card: ProvenanceCard, digest: string): void {
  assertValidProvenanceCard(card);
  assertValidSha1(digest, 'digest');
  if (digest !== card.source.sha1) {
    throw new ProvenanceError(
      'invalid_card',
      `el digest de la fuente ${card.source.id} no coincide con la tarjeta`,
    );
  }
}
