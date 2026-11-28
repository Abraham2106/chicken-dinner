// Tarjetas inmutables. La escalera de pistas va de la más general a la más
// específica: retirar la última deja al alumno con el andamiaje más débil.

import { LearningLoopError } from './errors.ts';
import { assertNonEmpty, assertStringArray } from './validate.ts';
import type { Card, CardInput, CardView } from './types.ts';

export function createCard(input: CardInput): Card {
  if (input === null || typeof input !== 'object') {
    throw new LearningLoopError('invalid_card', 'la tarjeta debe ser un objeto');
  }
  const id = assertNonEmpty(input.id, 'id', 'invalid_card');
  const prompt = assertNonEmpty(input.prompt, 'prompt', 'invalid_card');
  const answer = assertNonEmpty(input.answer, 'answer', 'invalid_card');
  const hints = assertStringArray(input.hints, 'hints', 'invalid_card');
  const accepted = assertStringArray(input.accepted, 'accepted', 'invalid_card');
  return Object.freeze({ id, prompt, answer, hints, accepted });
}

export function cardView(card: Card): CardView {
  return Object.freeze({
    id: card.id,
    prompt: card.prompt,
    hintCount: card.hints.length,
  });
}
