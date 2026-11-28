// Funciones puras de la tarjeta de procedencia: validar, inspeccionar, renderizar
// y parsear. Fuentes oficiales leídas:
// https://www.youtube.com/watch?v=6EHK5AZwXeA
// https://luma.com/pinecone-vectors-to-context
// https://www.pinecone.io/compare/best-knowledge-engine-platforms/
// https://www.pinecone.io/learn/how-knowledge-engines-work/
// https://docs.fly.io/sprites/concepts/connectors
// Sin llaves ni tokens en código o logs; un error de API nunca es "no" ni lista
// vacía: aquí ningún error se silencia y ninguna validación devuelve un vacío.

import { ProvenanceError } from './errors.ts';
import { SHA1_PATTERN, type ProvenanceCard } from './types.ts';

function sha1IsValid(value: unknown): value is string {
  return typeof value === 'string' && SHA1_PATTERN.test(value);
}

function nonEmpty(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function cardProblem(value: unknown): string | null {
  if (!isObject(value)) {
    return 'tarjeta';
  }
  const source = value['source'];
  if (!isObject(source)) {
    return 'source';
  }
  if (!nonEmpty(source['id'])) {
    return 'source.id';
  }
  if (!sha1IsValid(source['sha1'])) {
    return 'source.sha1';
  }
  if (!nonEmpty(source['location'])) {
    return 'source.location';
  }
  const toolRun = value['toolRun'];
  if (!isObject(toolRun)) {
    return 'toolRun';
  }
  if (!nonEmpty(toolRun['runId'])) {
    return 'toolRun.runId';
  }
  if (!nonEmpty(toolRun['tool'])) {
    return 'toolRun.tool';
  }
  if (!nonEmpty(toolRun['model'])) {
    return 'toolRun.model';
  }
  if (!nonEmpty(toolRun['provider'])) {
    return 'toolRun.provider';
  }
  const sprite = value['sprite'];
  if (!isObject(sprite)) {
    return 'sprite';
  }
  if (!nonEmpty(sprite['sprite'])) {
    return 'sprite.sprite';
  }
  if (!nonEmpty(sprite['permission'])) {
    return 'sprite.permission';
  }
  const observedAt = value['observedAt'];
  if (typeof observedAt !== 'string' || !Number.isFinite(Date.parse(observedAt))) {
    return 'observedAt';
  }
  return null;
}

export function assertValidSha1(value: string, label?: string): void {
  if (!sha1IsValid(value)) {
    const subject = label === undefined ? 'sha1' : label;
    throw new ProvenanceError(
      'invalid_card',
      `${subject}: se esperaba un SHA-1 hexadecimal de 40 caracteres en minúscula`,
    );
  }
}

export function assertValidProvenanceCard(card: ProvenanceCard): void {
  const problem = cardProblem(card);
  if (problem !== null) {
    throw new ProvenanceError('invalid_card', `tarjeta de procedencia inválida: campo ${problem}`);
  }
  assertValidSha1(card.source.sha1, 'source.sha1');
}

export function isProvenanceCard(value: unknown): value is ProvenanceCard {
  return cardProblem(value) === null;
}

export function renderCardText(card: ProvenanceCard): string {
  assertValidProvenanceCard(card);
  return [
    'Fuente:',
    `  id: ${card.source.id}`,
    `  sha1: ${card.source.sha1}`,
    `  ubicación: ${card.source.location}`,
    'Herramienta:',
    `  run_id: ${card.toolRun.runId}`,
    `  herramienta: ${card.toolRun.tool}`,
    `  modelo: ${card.toolRun.model}`,
    `  proveedor: ${card.toolRun.provider}`,
    'Sprite:',
    `  nombre: ${card.sprite.sprite}`,
    `  permiso: ${card.sprite.permission}`,
    `Fecha observada: ${card.observedAt}`,
  ].join('\n');
}

export function renderCardJson(card: ProvenanceCard): string {
  assertValidProvenanceCard(card);
  return JSON.stringify(
    {
      source: {
        id: card.source.id,
        sha1: card.source.sha1,
        location: card.source.location,
      },
      toolRun: {
        runId: card.toolRun.runId,
        tool: card.toolRun.tool,
        model: card.toolRun.model,
        provider: card.toolRun.provider,
      },
      sprite: {
        sprite: card.sprite.sprite,
        permission: card.sprite.permission,
      },
      observedAt: card.observedAt,
    },
    null,
    2,
  );
}

export function parseCardJson(text: string): ProvenanceCard {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new ProvenanceError('invalid_card', 'JSON de tarjeta de procedencia malformado', { cause });
  }
  try {
    assertValidProvenanceCard(parsed as ProvenanceCard);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : 'error desconocido';
    throw new ProvenanceError('invalid_card', `JSON de tarjeta de procedencia inválido: ${detail}`, { cause });
  }
  return parsed as ProvenanceCard;
}

const CARD_KEYS: readonly string[] = ['source', 'toolRun', 'sprite', 'observedAt'];
const SOURCE_KEYS: readonly string[] = ['id', 'sha1', 'location'];
const TOOL_RUN_KEYS: readonly string[] = ['runId', 'tool', 'model', 'provider'];
const SPRITE_KEYS: readonly string[] = ['sprite', 'permission'];

function hasExactKeys(value: unknown, keys: readonly string[]): boolean {
  if (!isObject(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

export function hasStrictCardShape(value: unknown): boolean {
  if (!isObject(value) || !hasExactKeys(value, CARD_KEYS)) return false;
  const source = value['source'];
  const toolRun = value['toolRun'];
  const sprite = value['sprite'];
  return (
    hasExactKeys(source, SOURCE_KEYS) &&
    hasExactKeys(toolRun, TOOL_RUN_KEYS) &&
    hasExactKeys(sprite, SPRITE_KEYS)
  );
}

export function assertStrictCardShape(card: ProvenanceCard): void {
  assertValidProvenanceCard(card);
  if (!hasStrictCardShape(card)) {
    throw new ProvenanceError('invalid_card', 'la tarjeta tiene campos desconocidos o ausentes');
  }
}

export function parseCardJsonStrict(text: string): ProvenanceCard {
  const card = parseCardJson(text);
  assertStrictCardShape(card);
  return card;
}
