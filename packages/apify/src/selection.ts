// Selección de Actores de la Store con criterio explícito y registrado.
// La decisión devuelve el criterio exacto usado, la fecha, cuántos candidatos
// se evaluaron y el motivo de cada rechazo. Un error de la Store ya habría
// lanzado ApifyError aguas arriba: aquí nunca se disfraza de "no hay candidatos".
// Campos de señales: https://docs.apify.com/api/v2/store-get (stats)

import { ApifyError } from './errors.ts';
import type { ActorSelection, RejectedActor, SelectionCriterion, StoreActorWithSignals, StoreSearchResult } from './types.ts';

const NUMERIC_KEYS = [
  'minTotalRuns',
  'minTotalUsers',
  'minUsers30Days',
  'minRating',
  'minReviewCount',
  'maxResults',
] as const;
const ALL_KEYS = new Set<string>([...NUMERIC_KEYS, 'requirePricingModel', 'requireVerified']);
const PRICING_MODELS = ['FREE', 'PRICE_PER_DATASET_ITEM', 'PAY_PER_EVENT'] as const;

function validateCriterion(criterion: SelectionCriterion): void {
  for (const key of Object.keys(criterion)) {
    if (!ALL_KEYS.has(key)) {
      throw new ApifyError('invalid_option', `criterio desconocido: ${key}`);
    }
  }
  for (const key of NUMERIC_KEYS) {
    const value = criterion[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value < 0) {
      throw new ApifyError('invalid_option', `${key} debe ser un número finito >= 0`);
    }
    if (key === 'minRating' && value > 5) {
      throw new ApifyError('invalid_option', 'minRating debe estar entre 0 y 5');
    }
    if (key === 'maxResults' && !Number.isInteger(value)) {
      throw new ApifyError('invalid_option', 'maxResults debe ser entero >= 1');
    }
  }
  if (criterion.requirePricingModel !== undefined && !(PRICING_MODELS as readonly string[]).includes(criterion.requirePricingModel)) {
    throw new ApifyError('invalid_option', `requirePricingModel debe ser uno de ${PRICING_MODELS.join(', ')}`);
  }
  if (criterion.requireVerified !== undefined && typeof criterion.requireVerified !== 'boolean') {
    throw new ApifyError('invalid_option', 'requireVerified debe ser booleano');
  }
}

function below(value: number | null, label: string, minimum: number): string | null {
  if (value === null) return `${label} no reportado por la API`;
  if (value < minimum) return `${label}=${value} < ${minimum}`;
  return null;
}

function failuresOf(actor: StoreActorWithSignals, criterion: SelectionCriterion): string[] {
  const failures: string[] = [];
  const runs = below(actor.signals.runs, 'totalRuns', criterion.minTotalRuns ?? 0);
  if (runs !== null) failures.push(runs);
  const users = below(actor.signals.users, 'totalUsers', criterion.minTotalUsers ?? 0);
  if (users !== null) failures.push(users);
  const users30 = below(actor.signals.users30Days, 'totalUsers30Days', criterion.minUsers30Days ?? 0);
  if (users30 !== null) failures.push(users30);
  const rating = below(actor.signals.rating, 'actorReviewRating', criterion.minRating ?? 0);
  if (rating !== null) failures.push(rating);
  const reviews = below(actor.signals.reviews, 'actorReviewCount', criterion.minReviewCount ?? 0);
  if (reviews !== null) failures.push(reviews);
  if (criterion.requirePricingModel !== undefined && actor.pricingModel !== criterion.requirePricingModel) {
    failures.push(`pricingModel=${actor.pricingModel ?? 'desconocido'} != ${criterion.requirePricingModel}`);
  }
  if (criterion.requireVerified === true && !actor.isVerified) failures.push('Actor no verificado');
  return failures;
}

function successReasonsOf(actor: StoreActorWithSignals, criterion: SelectionCriterion): string[] {
  const reasons: string[] = ['cumple el criterio registrado'];
  if (criterion.minTotalRuns !== undefined) reasons.push(`totalRuns=${actor.signals.runs ?? 'no reportado'} >= ${criterion.minTotalRuns}`);
  if (criterion.minTotalUsers !== undefined) reasons.push(`totalUsers=${actor.signals.users} >= ${criterion.minTotalUsers}`);
  if (criterion.minUsers30Days !== undefined) reasons.push(`totalUsers30Days=${actor.signals.users30Days ?? 'no reportado'} >= ${criterion.minUsers30Days}`);
  if (criterion.minRating !== undefined) reasons.push(`actorReviewRating=${actor.signals.rating ?? 'no reportado'} >= ${criterion.minRating}`);
  if (criterion.minReviewCount !== undefined) reasons.push(`actorReviewCount=${actor.signals.reviews} >= ${criterion.minReviewCount}`);
  if (criterion.requirePricingModel !== undefined) reasons.push(`pricingModel=${actor.pricingModel ?? 'desconocido'} == ${criterion.requirePricingModel}`);
  if (criterion.requireVerified !== undefined) reasons.push(`isVerified=${actor.isVerified}`);
  reasons.push(`desempate por señales de uso: totalRuns=${actor.signals.runs ?? 'no reportado'}, totalUsers30Days=${actor.signals.users30Days ?? 'no reportado'}, totalUsers=${actor.signals.users}`);
  return reasons;
}

function descendingNullable(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareByUsage(a: StoreActorWithSignals, b: StoreActorWithSignals): number {
  const runs = descendingNullable(a.signals.runs, b.signals.runs);
  if (runs !== 0) return runs;
  const recent = descendingNullable(a.signals.users30Days, b.signals.users30Days);
  if (recent !== 0) return recent;
  const rating = descendingNullable(a.signals.rating, b.signals.rating);
  if (rating !== 0) return rating;
  const users = b.signals.users - a.signals.users;
  if (users !== 0) return users;
  return a.name.localeCompare(b.name);
}

// Devuelve la decisión completa. chosen === null significa "ningún candidato
// pasó el criterio", con los motivos de cada rechazo registrados en rejected.
export function chooseStoreActor(
  result: StoreSearchResult,
  criterion: SelectionCriterion,
  now: () => Date = () => new Date(),
): ActorSelection {
  validateCriterion(criterion);
  if (!Array.isArray(result.items)) {
    throw new ApifyError('invalid_input', 'result.items debe ser un array');
  }
  const candidates = criterion.maxResults === undefined
    ? result.items
    : result.items.slice(0, criterion.maxResults);

  const passing: Array<{ actor: StoreActorWithSignals; reasons: string[] }> = [];
  const rejected: RejectedActor[] = [];
  for (const actor of candidates) {
    const failures = failuresOf(actor, criterion);
    if (failures.length > 0) {
      rejected.push({ id: actor.id, name: actor.name, reasons: failures });
    } else {
      passing.push({ actor, reasons: successReasonsOf(actor, criterion) });
    }
  }
  passing.sort((a, b) => compareByUsage(a.actor, b.actor));

  return {
    criterion: { ...criterion },
    evaluatedAt: now().toISOString(),
    considered: candidates.length,
    chosen: passing[0] ?? null,
    rejected,
  };
}
