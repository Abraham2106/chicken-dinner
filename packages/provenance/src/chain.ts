// Registro encadenado de tarjetas de procedencia: cada entrada guarda su propio
// hash y el hash de la anterior, de modo que borrar, reordenar o editar una
// tarjeta rompe la verificación. Serialización NDJSON estricta y auditoría.
// Referencia de formato: la tarjeta se renderiza con renderCardJson, que ya
// fija el orden de las claves, así que el hash es reproducible entre equipos.

import { assertStrictCardShape, assertValidProvenanceCard, renderCardJson } from './card.ts';
import { sha1Hex } from './digest.ts';
import { ProvenanceError } from './errors.ts';
import { SHA1_PATTERN, type ProvenanceCard } from './types.ts';

export interface ChainEntry {
  readonly index: number;
  readonly previous: string | null;
  readonly hash: string;
  readonly card: ProvenanceCard;
}

export interface ChainAudit {
  readonly ok: boolean;
  readonly checked: number;
  readonly problem: string | null;
}

const GENESIS = 'GENESIS';
const ENTRY_KEYS: readonly string[] = ['index', 'previous', 'hash', 'card'];
const CARD_KEYS: readonly string[] = ['source', 'toolRun', 'sprite', 'observedAt'];
const SOURCE_KEYS: readonly string[] = ['id', 'sha1', 'location'];
const TOOL_RUN_KEYS: readonly string[] = ['runId', 'tool', 'model', 'provider'];
const SPRITE_KEYS: readonly string[] = ['sprite', 'permission'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: unknown, keys: readonly string[]): boolean {
  if (!isRecord(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, i) => key === expected[i]);
}

function strictCardShape(value: unknown): boolean {
  if (!hasExactKeys(value, CARD_KEYS) || !isRecord(value)) return false;
  return (
    hasExactKeys(value['source'], SOURCE_KEYS) &&
    hasExactKeys(value['toolRun'], TOOL_RUN_KEYS) &&
    hasExactKeys(value['sprite'], SPRITE_KEYS)
  );
}

// La imagen del hash incluye el eslabón anterior, el índice y la tarjeta
// completa en orden canónico; el centinela GENESIS distingue la primera entrada
// de una entrada con previous vacío.
export function hashChainEntry(index: number, previous: string | null, card: ProvenanceCard): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new ProvenanceError('invalid_chain', 'el índice de la cadena debe ser un entero ≥ 0');
  }
  if (previous !== null && !SHA1_PATTERN.test(previous)) {
    throw new ProvenanceError('invalid_chain', 'el hash anterior no es un SHA-1 válido');
  }
  assertValidProvenanceCard(card);
  const preimage = `${previous ?? GENESIS}\n${index}\n${renderCardJson(card)}`;
  return sha1Hex(Buffer.from(preimage, 'utf8'));
}

export function makeChainEntry(index: number, previous: string | null, card: ProvenanceCard): ChainEntry {
  return { index, previous, hash: hashChainEntry(index, previous, card), card };
}

export function verifyChain(entries: readonly ChainEntry[]): ChainAudit {
  if (!Array.isArray(entries)) {
    throw new ProvenanceError('invalid_chain', 'la cadena debe ser una lista de entradas');
  }
  let expectedPrevious: string | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!isRecord(entry) || !hasExactKeys(entry, ENTRY_KEYS)) {
      return { ok: false, checked: i, problem: 'entrada con campos ausentes o desconocidos' };
    }
    if (entry['index'] !== i) {
      return { ok: false, checked: i, problem: 'índice fuera de secuencia' };
    }
    if (entry['previous'] !== expectedPrevious) {
      return { ok: false, checked: i, problem: 'el eslabón anterior no coincide' };
    }
    const hash = entry['hash'];
    if (typeof hash !== 'string' || !SHA1_PATTERN.test(hash)) {
      return { ok: false, checked: i, problem: 'hash de entrada no válido' };
    }
    try {
      const card = entry['card'] as ProvenanceCard;
      assertValidProvenanceCard(card);
      if (!strictCardShape(card)) {
        return { ok: false, checked: i, problem: 'tarjeta con campos ausentes o desconocidos' };
      }
      if (hash !== hashChainEntry(i, entry['previous'] as string | null, card)) {
        return { ok: false, checked: i, problem: 'el hash no coincide con el contenido' };
      }
    } catch {
      return { ok: false, checked: i, problem: 'tarjeta inválida dentro de la cadena' };
    }
    expectedPrevious = hash;
  }
  return { ok: true, checked: entries.length, problem: null };
}

export function assertValidChain(entries: readonly ChainEntry[]): void {
  const audit = verifyChain(entries);
  if (!audit.ok) {
    throw new ProvenanceError(
      'invalid_chain',
      `cadena rota en la entrada ${audit.checked}: ${audit.problem ?? 'motivo desconocido'}`,
    );
  }
}

export function appendCardChain(entries: readonly ChainEntry[], card: ProvenanceCard): readonly ChainEntry[] {
  assertValidChain(entries);
  const head = entries[entries.length - 1];
  const previous = head === undefined ? null : head.hash;
  const entry = makeChainEntry(entries.length, previous, card);
  return [...entries, entry];
}

export function chainFromCards(cards: readonly ProvenanceCard[]): readonly ChainEntry[] {
  if (!Array.isArray(cards)) {
    throw new ProvenanceError('invalid_chain', 'la lista de tarjetas no es válida');
  }
  return cards.reduce<readonly ChainEntry[]>((entries, card) => appendCardChain(entries, card), []);
}

export function chainHead(entries: readonly ChainEntry[]): ChainEntry | null {
  assertValidChain(entries);
  return entries[entries.length - 1] ?? null;
}

export function chainHashes(entries: readonly ChainEntry[]): readonly string[] {
  assertValidChain(entries);
  return entries.map((entry) => entry.hash);
}

export function renderChainNdjson(entries: readonly ChainEntry[]): string {
  assertValidChain(entries);
  const lines = entries.map((entry) =>
    JSON.stringify({
      index: entry.index,
      previous: entry.previous,
      hash: entry.hash,
      card: JSON.parse(renderCardJson(entry.card)) as unknown,
    }),
  );
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

export function parseChainNdjson(text: string): readonly ChainEntry[] {
  if (typeof text !== 'string') {
    throw new ProvenanceError('invalid_chain', 'la cadena serializada debe ser texto');
  }
  const lines = text.split('\n').filter((line) => line.length > 0);
  const entries: ChainEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new ProvenanceError('invalid_chain', `línea ${i} de la cadena malformada`, { cause });
    }
    if (!isRecord(parsed) || !hasExactKeys(parsed, ENTRY_KEYS)) {
      throw new ProvenanceError('invalid_chain', `línea ${i} con campos ausentes o desconocidos`);
    }
    if (parsed['index'] !== i) {
      throw new ProvenanceError('invalid_chain', `línea ${i} con índice fuera de secuencia`);
    }
    const previous = parsed['previous'];
    if (previous !== null && (typeof previous !== 'string' || !SHA1_PATTERN.test(previous))) {
      throw new ProvenanceError('invalid_chain', `línea ${i} con eslabón anterior inválido`);
    }
    const card = parsed['card'] as ProvenanceCard;
    try {
      assertStrictCardShape(card);
    } catch (cause) {
      throw new ProvenanceError('invalid_chain', `línea ${i} con tarjeta inválida`, { cause });
    }
    entries.push({
      index: i,
      previous,
      hash: parsed['hash'] as string,
      card,
    });
  }
  const audit = verifyChain(entries);
  if (!audit.ok) {
    throw new ProvenanceError(
      'invalid_chain',
      `cadena serializada rota en la entrada ${audit.checked}: ${audit.problem ?? 'motivo desconocido'}`,
    );
  }
  return entries;
}

export function renderChainText(entries: readonly ChainEntry[]): string {
  const audit = verifyChain(entries);
  const lines = [
    `Entradas: ${entries.length}`,
    `Integridad: ${audit.ok ? 'correcta' : `rota (${audit.problem ?? 'motivo desconocido'})`}`,
  ];
  const head = audit.ok ? entries[entries.length - 1] : undefined;
  lines.push(`Cabecera: ${head === undefined ? 'sin entradas' : head.hash}`);
  for (const entry of entries) {
    lines.push(`${entry.index}: ${entry.card.source.id} -> ${entry.hash}`);
  }
  return lines.join('\n');
}
