// Tarjeta de procedencia: archivo + sha1, run_id, modelo y permiso.
// Los cinco campos son obligatorios: si falta uno, la lectura falla con un
// error tipado en vez de devolver una procedencia incompleta.
//   https://docs.pinecone.io/reference/api/2026-07/data-plane/upsert_documents
//   (los campos no declarados en el schema se guardan como metadatos)

import { createHash } from 'node:crypto';

import { PineconeError } from './errors.ts';
import { PROVENANCE_FIELDS, type Provenance } from './types.ts';

export const SHA1_PATTERN = /^[0-9a-f]{40}$/;

export function sha1Hex(text: string): string {
  return createHash('sha1').update(text, 'utf8').digest('hex');
}

export function assertValidSha1(sha1: string): void {
  if (!SHA1_PATTERN.test(sha1)) {
    throw new PineconeError('provenance', 'sha1 debe ser hexadecimal minúsculo de 40 caracteres');
  }
}

function assertField(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new PineconeError('provenance', `${label} de procedencia ausente o vacío`);
  }
  return value;
}

export function assertValidProvenance(value: Provenance): void {
  assertField(value.file, 'file');
  assertField(value.sha1, 'sha1');
  assertValidSha1(value.sha1);
  assertField(value.runId, 'runId');
  assertField(value.model, 'model');
  assertField(value.permission, 'permission');
}

/** Convierte la tarjeta en metadatos de documento (claves prov_*). */
export function provenanceToMetadata(value: Provenance): Record<string, string> {
  assertValidProvenance(value);
  return {
    [PROVENANCE_FIELDS.file]: value.file,
    [PROVENANCE_FIELDS.sha1]: value.sha1,
    [PROVENANCE_FIELDS.runId]: value.runId,
    [PROVENANCE_FIELDS.model]: value.model,
    [PROVENANCE_FIELDS.permission]: value.permission,
  };
}

/** Reconstruye y valida la tarjeta desde metadatos devueltos por Pinecone. */
export function provenanceFromMetadata(metadata: Readonly<Record<string, unknown>>): Provenance {
  const provenance: Provenance = {
    file: assertField(metadata[PROVENANCE_FIELDS.file], 'file'),
    sha1: assertField(metadata[PROVENANCE_FIELDS.sha1], 'sha1'),
    runId: assertField(metadata[PROVENANCE_FIELDS.runId], 'runId'),
    model: assertField(metadata[PROVENANCE_FIELDS.model], 'model'),
    permission: assertField(metadata[PROVENANCE_FIELDS.permission], 'permission'),
  };
  assertValidProvenance(provenance);
  return provenance;
}

/** Filtro de metadata para aislar documentos por permiso dentro de un namespace. */
export function permissionFilter(permission: string): Record<string, { $eq: string }> {
  assertField(permission, 'permission');
  return { [PROVENANCE_FIELDS.permission]: { $eq: permission } };
}

/** Identificador determinista de un fragmento: archivo + hash del contenido. */
export function provenanceDocumentId(file: string, text: string, index = 0): string {
  assertField(file, 'file');
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new PineconeError('invalid_input', 'índice de fragmento inválido');
  }
  return `${sha1Hex(file)}:${sha1Hex(text)}:${index}`;
}
