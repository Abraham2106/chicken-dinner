// Persistencia en archivos del relevo. El puerto es asíncrono y está inyectado:
// la misma suite de contrato corre con memoria, con node:fs y con HTTP falso.
// Ningún fallo se traduce en "no hay relevo": se lanza un HandoffError tipado.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseHandoff, serializeHandoff } from './codec.ts';
import { HandoffError, isHandoffError } from './errors.ts';
import { assertHandoff } from './schema.ts';
import { ID_PATTERN, SCHEMA_VERSION, type Handoff, type HandoffDraft } from './types.ts';

export interface HandoffStore {
  readonly name: string;
  read(id: string): Promise<Handoff>;
  write(handoff: Handoff): Promise<void>;
  list(): Promise<readonly string[]>;
}

export interface NodeFsStoreOptions {
  readonly dir: string;
  readonly name?: string;
}

function checkedId(id: string): string {
  if (!ID_PATTERN.test(id)) throw new HandoffError('invalid_option', `id de relevo inválido: ${id}`);
  return id;
}

export function nodeFsStore(options: NodeFsStoreOptions): HandoffStore {
  const fileOf = (id: string): string => join(options.dir, `${checkedId(id)}.json`);
  return {
    name: options.name ?? 'fs',
    async read(id: string): Promise<Handoff> {
      let text: string;
      try {
        text = await readFile(fileOf(id), 'utf8');
      } catch (cause) {
        const code = isHandoffError(cause) ? cause.code : (cause as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') throw new HandoffError('not_found', `no existe el relevo ${id}`, { cause });
        throw new HandoffError('io', `no se pudo leer el relevo ${id}`, { cause });
      }
      return parseHandoff(text);
    },
    async write(handoff: Handoff): Promise<void> {
      const value = assertHandoff(handoff);
      const data = serializeHandoff(value);
      try {
        await mkdir(options.dir, { recursive: true });
      } catch (cause) {
        throw new HandoffError('io', `no se pudo crear ${options.dir}`, { cause });
      }
      const finalPath = fileOf(value.id);
      const tempPath = `${finalPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(tempPath, data, 'utf8');
        await rename(tempPath, finalPath);
      } catch (cause) {
        throw new HandoffError('io', `no se pudo escribir el relevo ${value.id}`, { cause });
      }
    },
    async list(): Promise<readonly string[]> {
      let entries: string[];
      try {
        entries = await readdir(options.dir);
      } catch (cause) {
        const code = (cause as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') throw new HandoffError('not_found', `no existe el directorio ${options.dir}`, { cause });
        throw new HandoffError('io', `no se pudo listar ${options.dir}`, { cause });
      }
      return entries
        .filter((entry) => entry.endsWith('.json'))
        .map((entry) => entry.slice(0, -5))
        .filter((entry) => ID_PATTERN.test(entry))
        .sort();
    },
  };
}

export interface CreateHandoffOptions {
  readonly id?: string;
  readonly now?: () => Date;
}

export function createHandoff(draft: HandoffDraft, options: CreateHandoffOptions = {}): Handoff {
  const now = (options.now ?? (() => new Date()))().toISOString();
  return assertHandoff({
    schema: SCHEMA_VERSION,
    id: options.id ?? draft.id ?? randomUUID(),
    parent: draft.parent ?? null,
    identity: draft.identity,
    objective: draft.objective,
    status: draft.status,
    log: draft.log ?? [],
    pending: draft.pending ?? [],
    decisions: draft.decisions ?? [],
    risks: draft.risks ?? [],
    evidence: draft.evidence ?? [],
    createdAt: draft.createdAt ?? now,
    updatedAt: draft.updatedAt ?? now,
  });
}

// Sucesor: hereda la cadena salvo que se indique otra cosa.
export function nextHandoff(
  previous: Handoff,
  draft: HandoffDraft,
  options: CreateHandoffOptions = {},
): Handoff {
  return createHandoff({ ...draft, parent: draft.parent ?? previous.id }, options);
}

// Recorre la cadena desde la raíz hasta el relevo pedido. Un fallo de lectura
// se propaga; un ciclo es un relevo inválido, no una lista vacía.
export async function readChain(store: HandoffStore, id: string, maxLinks = 100): Promise<readonly Handoff[]> {
  if (!Number.isInteger(maxLinks) || maxLinks < 1) {
    throw new HandoffError('invalid_option', 'maxLinks debe ser un entero positivo');
  }
  const chain: Handoff[] = [];
  const seen = new Set<string>();
  let cursor: string | null = checkedId(id);
  for (let link = 0; link < maxLinks && cursor !== null; link++) {
    if (seen.has(cursor)) throw new HandoffError('invalid_handoff', `ciclo en la cadena: ${cursor}`);
    seen.add(cursor);
    const handoff = await store.read(cursor);
    chain.push(handoff);
    cursor = handoff.parent;
  }
  if (cursor !== null) throw new HandoffError('invalid_handoff', `cadena más larga de ${maxLinks} relevos`);
  return chain.reverse();
}
