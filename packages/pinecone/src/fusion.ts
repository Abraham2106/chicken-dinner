// Fusión client-side de rankings con Reciprocal Rank Fusion (RRF). Las dos
// búsquedas (densa y sparse) se hacen por separado porque la Documents API
// permite una sola cláusula vectorial por petición; se funden las posiciones,
// no las puntuaciones, que no son comparables entre señales.
//   https://docs.pinecone.io/guides/search/hybrid-search
//   https://docs.pinecone.io/guides/search/reciprocal-rank-fusion

import { PineconeError } from './errors.ts';
import { DEFAULT_RRF_K } from './types.ts';

export function reciprocalRankFusion(
  rankings: readonly (readonly string[])[],
  k = DEFAULT_RRF_K,
): Map<string, number> {
  if (!Number.isFinite(k) || k <= 0) {
    throw new PineconeError('invalid_input', 'k de RRF debe ser un número positivo');
  }
  const scores = new Map<string, number>();
  rankings.forEach((ranking, rankingIndex) => {
    const seen = new Set<string>();
    ranking.forEach((id, position) => {
      if (id === '') throw new PineconeError('invalid_input', 'id vacío en un ranking');
      if (seen.has(id)) return; // un id solo contribuye una vez por ranking
      seen.add(id);
      const rank = position + 1;
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank));
      if (!Number.isFinite(scores.get(id))) {
        throw new PineconeError('parse', `puntuación RRF no finita en ranking ${rankingIndex}`);
      }
    });
  });
  return scores;
}

export function rankedIds(scores: ReadonlyMap<string, number>): readonly string[] {
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
}

export function rankPositions(ranking: readonly string[]): Map<string, number> {
  const positions = new Map<string, number>();
  ranking.forEach((id, index) => {
    if (!positions.has(id)) positions.set(id, index + 1);
  });
  return positions;
}
