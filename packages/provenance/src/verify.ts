// Verificación remota de tarjetas sobre el transporte HTTP inyectable: se pide
// el SHA-1 de la fuente y se compara con el declarado en la tarjeta. Un fallo
// de red o HTTP se propaga como ProvenanceError; una discrepancia de digest se
// reporta como resultado negativo con motivo, nunca como "no hay problema" ni
// como una lista vacía. El cuerpo del error remoto nunca entra en el reporte.

import { assertValidProvenanceCard } from './card.ts';
import { assertCardMatchesDigest, fetchSourceDigest } from './digest.ts';
import { ProvenanceError } from './errors.ts';
import type { HttpTransport, RemoteEndpoint } from './transport.ts';
import type { ProvenanceCard } from './types.ts';

export interface CardVerification {
  readonly cardId: string;
  readonly sourceId: string;
  readonly ok: boolean;
  readonly digest: string;
  readonly problem: string | null;
}

export interface RemoteVerificationOptions {
  readonly transport: HttpTransport;
  readonly endpoint: RemoteEndpoint;
  readonly card: ProvenanceCard;
  readonly path?: string;
}

export interface BatchVerificationOptions {
  readonly transport: HttpTransport;
  readonly endpoint: RemoteEndpoint;
  readonly cards: readonly ProvenanceCard[];
}

export async function verifyCardRemote(options: RemoteVerificationOptions): Promise<CardVerification> {
  const card = options.card;
  assertValidProvenanceCard(card);
  const path = options.path ?? card.source.location;
  const digest = await fetchSourceDigest({ transport: options.transport, endpoint: options.endpoint, path });
  const base = { cardId: card.source.id, sourceId: card.source.id, digest };
  try {
    assertCardMatchesDigest(card, digest);
    return { ...base, ok: true, problem: null };
  } catch {
    return { ...base, ok: false, problem: 'el digest remoto no coincide con la tarjeta' };
  }
}

export async function verifyCardsRemote(options: BatchVerificationOptions): Promise<readonly CardVerification[]> {
  if (!Array.isArray(options.cards)) {
    throw new ProvenanceError('invalid_card', 'la lista de tarjetas no es válida');
  }
  const results: CardVerification[] = [];
  for (const card of options.cards) {
    results.push(await verifyCardRemote({ transport: options.transport, endpoint: options.endpoint, card }));
  }
  return results;
}

export function renderVerificationText(results: readonly CardVerification[]): string {
  const failed = results.filter((result) => !result.ok).length;
  const lines = [`Verificadas: ${results.length}`, `Correctas: ${results.length - failed}`, `Incorrectas: ${failed}`];
  for (const result of results) {
    lines.push(
      `${result.ok ? 'OK' : 'FALLO'} ${result.cardId} sha1=${result.digest}${result.problem === null ? '' : ` (${result.problem})`}`,
    );
  }
  return lines.join('\n');
}
