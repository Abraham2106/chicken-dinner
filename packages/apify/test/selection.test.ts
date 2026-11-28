import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chooseStoreActor, isApifyError, usageSignalsOf, type StoreActor, type StoreActorWithSignals, type StoreSearchResult } from '../src/index.ts';

function actor(
  id: string,
  name: string,
  users: number,
  runs: number | null,
  users30Days: number | null = 10,
  rating: number | null = 4.5,
  isVerified = true,
  pricingModel: StoreActor['pricingModel'] = 'PAY_PER_EVENT',
): StoreActorWithSignals {
  const base: StoreActor = {
    id, name, username: 'apify', title: name, description: null, url: null,
    categories: [], badge: null, isVerified, pricingModel,
    stats: {
      totalUsers: users, totalRuns: runs, totalUsers7Days: 1, totalUsers30Days: users30Days,
      totalUsers90Days: 20, actorReviewRating: rating, actorReviewCount: 5,
    },
  };
  return { ...base, signals: usageSignalsOf(base) };
}

function result(items: readonly StoreActorWithSignals[]): StoreSearchResult {
  return { items, total: items.length, count: items.length, offset: 0, limit: 100 };
}

const NOW = (): Date => new Date('2026-11-27T00:00:00.000Z');

describe('selección de Actores con criterio registrado', () => {
  it('sin umbrales elige por mayor señal de uso y registra el desempate', () => {
    const selection = chooseStoreActor(
      result([actor('b', 'pequeno', 10, 100), actor('a', 'grande', 1000, 5000)]),
      {},
      NOW,
    );
    assert.equal(selection.chosen?.actor.id, 'a');
    assert.equal(selection.considered, 2);
    assert.ok(selection.chosen?.reasons.some((reason) => reason.includes('desempate por señales de uso')));
  });

  it('rechaza con motivo explícito cada candidato que no cumple', () => {
    const selection = chooseStoreActor(
      result([actor('b', 'pequeno', 10, 20, 2, 3.1, false), actor('a', 'grande', 1000, 5000)]),
      { minTotalRuns: 1000, minTotalUsers: 100, minRating: 4, requireVerified: true },
      NOW,
    );
    assert.equal(selection.chosen?.actor.id, 'a');
    assert.equal(selection.rejected.length, 1);
    assert.equal(selection.rejected[0]!.id, 'b');
    assert.ok(selection.rejected[0]!.reasons.some((reason) => reason.includes('totalRuns=20 < 1000')));
    assert.ok(selection.rejected[0]!.reasons.some((reason) => reason.includes('no verificado')));
  });

  it('un totalRuns no reportado se rechaza por desconocido, no se trata como 0', () => {
    const selection = chooseStoreActor(result([actor('a', 'sin-datos', 100, null)]), { minTotalRuns: 1 }, NOW);
    assert.equal(selection.chosen, null);
    assert.ok(selection.rejected[0]!.reasons.some((reason) => reason.includes('no reportado')));
  });

  it('registra el criterio con copia y la fecha de evaluación', () => {
    const criterion = { minTotalUsers: 100, requirePricingModel: 'PAY_PER_EVENT' as const };
    const selection = chooseStoreActor(result([actor('a', 'grande', 1000, 5000)]), criterion, NOW);
    assert.deepEqual(selection.criterion, criterion);
    assert.notEqual(selection.criterion, criterion);
    assert.equal(selection.evaluatedAt, '2026-11-27T00:00:00.000Z');
  });

  it('maxResults limita los candidatos evaluados', () => {
    const selection = chooseStoreActor(
      result([actor('a', 'a', 10, 10), actor('b', 'b', 20, 20), actor('c', 'c', 30, 30)]),
      { maxResults: 2 },
      NOW,
    );
    assert.equal(selection.considered, 2);
    assert.equal(selection.chosen?.actor.name, 'b');
  });

  it('una búsqueda legítimamente vacía no se confunde con un error', () => {
    const selection = chooseStoreActor(result([]), { minTotalUsers: 1 }, NOW);
    assert.equal(selection.chosen, null);
    assert.deepEqual(selection.rejected, []);
    assert.equal(selection.considered, 0);
  });

  it('rechaza claves de criterio desconocidas y umbrales inválidos', () => {
    assert.throws(
      () => chooseStoreActor(result([]), { minTotalRun: 10 } as never, NOW),
      (error: unknown) => isApifyError(error, 'invalid_option'),
    );
    assert.throws(
      () => chooseStoreActor(result([]), { minRating: 6 }, NOW),
      (error: unknown) => isApifyError(error, 'invalid_option'),
    );
    assert.throws(
      () => chooseStoreActor(result([]), { maxResults: 1.5 }, NOW),
      (error: unknown) => isApifyError(error, 'invalid_option'),
    );
  });

  it('filtra por pricingModel y verificación', () => {
    const selection = chooseStoreActor(
      result([actor('a', 'gratis', 100, 100, 10, 4.5, false, 'FREE'), actor('b', 'ppe', 200, 200)]),
      { requirePricingModel: 'PAY_PER_EVENT', requireVerified: true },
      NOW,
    );
    assert.equal(selection.chosen?.actor.id, 'b');
    assert.ok(selection.rejected[0]!.reasons.some((reason) => reason.includes('pricingModel')));
  });
});
