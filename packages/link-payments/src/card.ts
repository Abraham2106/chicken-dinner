// Escritura segura de la tarjeta. La documentación de Fly pide escribirla a un
// archivo legible solo por el usuario en vez de imprimirla en la terminal.
// Ninguna función de este módulo imprime la tarjeta; `cardSummary` la redacta.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { open } from 'node:fs/promises';
import { LinkPaymentsError } from './errors.ts';
import type { SingleUseCard } from './types.ts';

export function cardSummary(card: SingleUseCard): string {
  return `tarjeta ${card.requestId} exp ${card.expMonth}/${card.expYear} vence ${card.expiresAt} (número y CVC redactados)`;
}

// `wx` evita sobrescribir un archivo existente; 0o600 importa solo en POSIX,
// en Windows el candidato debe revisar las ACL del directorio.
export async function writeCardToFile(path: string, card: SingleUseCard): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, 'wx', 0o600);
  } catch (error) {
    throw new LinkPaymentsError('api', `no se pudo crear el archivo de tarjeta en ${path}`, { cause: error });
  }
  try {
    await handle.writeFile(
      JSON.stringify(
        {
          requestId: card.requestId,
          number: card.number,
          cvc: card.cvc,
          expMonth: card.expMonth,
          expYear: card.expYear,
          expiresAt: card.expiresAt,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
  } catch (error) {
    throw new LinkPaymentsError('api', `no se pudo escribir la tarjeta en ${path}`, { cause: error });
  } finally {
    await handle.close();
  }
}
