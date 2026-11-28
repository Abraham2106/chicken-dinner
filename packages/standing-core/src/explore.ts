export function mulberry32(seed: number): () => number { let state = seed >>> 0; return () => { state = (state + 0x6D2B79F5) >>> 0; let value = state; value = Math.imul(value ^ (value >>> 15), value | 1); value ^= value + Math.imul(value ^ (value >>> 7), value | 61); return ((value ^ (value >>> 14)) >>> 0) / 4294967296; }; }
export interface Candidate { agentId: string; W: number }
export function chooseCounterparty<T extends Candidate>(candidates: readonly T[], rate: number, rng: () => number, knownThreshold = 0.35): T | undefined {
  if (!Number.isFinite(rate) || rate < 0 || rate > 1 || !Number.isFinite(knownThreshold) || knownThreshold < 0 || knownThreshold > 1) throw new RangeError('rate y knownThreshold deben estar en [0, 1]');
  if (!candidates.length) return undefined;
  if (candidates.some((candidate) => !Number.isFinite(candidate.W) || candidate.W < 0 || candidate.W > 1)) throw new RangeError('W candidato inválido');
  const explorationDraw = rng();
  if (!Number.isFinite(explorationDraw) || explorationDraw < 0 || explorationDraw >= 1) throw new RangeError('rng debe devolver valores en [0, 1)');
  if (explorationDraw < rate) { const weak = candidates.filter((candidate) => candidate.W < knownThreshold); if (weak.length) { const choice = rng(); if (!Number.isFinite(choice) || choice < 0 || choice >= 1) throw new RangeError('rng debe devolver valores en [0, 1)'); return weak[Math.floor(choice * weak.length)]!; } }
  return candidates.reduce((best, current) => current.W > best.W ? current : best);
}

