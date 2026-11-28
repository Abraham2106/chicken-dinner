// La tarjeta se escribe a un archivo, nunca a la terminal ni a logs.
// Documentación oficial: https://docs.fly.io/sprites/concepts/link-agent-payments

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardSummary, writeCardToFile } from '../src/card.ts';
import { isLinkPaymentsError } from '../src/errors.ts';
import type { SingleUseCard } from '../src/types.ts';

const card: SingleUseCard = {
  number: '4242424242424242',
  cvc: '123',
  expMonth: 12,
  expYear: 2030,
  expiresAt: '2026-11-28T00:00:00.000Z',
  requestId: 'lsrq_tarjeta',
};

describe('escritura segura de la tarjeta', () => {
  it('cardSummary nunca incluye número ni CVC', () => {
    const summary = cardSummary(card);
    assert.equal(summary.includes(card.number), false);
    assert.equal(summary.includes(card.cvc), false);
    assert.match(summary, /lsrq_tarjeta/);
  });

  it('writeCardToFile crea el archivo una sola vez y con el contenido esperado', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'link-payments-'));
    try {
      const path = join(dir, 'tarjeta.json');
      await writeCardToFile(path, card);
      const saved = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
      assert.equal(saved['number'], card.number);
      assert.equal(saved['cvc'], card.cvc);
      assert.equal(saved['expiresAt'], card.expiresAt);
      assert.equal(saved['requestId'], card.requestId);
      await assert.rejects(writeCardToFile(path, card), (error: unknown) => isLinkPaymentsError(error, 'api'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('un directorio inexistente es error tipado, no escritura silenciosa', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'link-payments-'));
    try {
      await assert.rejects(
        writeCardToFile(join(dir, 'sin-directorio', 'tarjeta.json'), card),
        (error: unknown) => isLinkPaymentsError(error, 'api'),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
