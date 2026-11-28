// Construcción y verificación del schema de un document index con embeddings
// integrados densos y sparse. El schema es inmutable tras la creación, así que
// un índice existente incompatible es un error, nunca un índice reutilizado.
//   https://docs.pinecone.io/reference/api/2026-07/control-plane/create_index
//   https://docs.pinecone.io/reference/api/2026-07/control-plane/describe_index

import { PineconeError } from './errors.ts';
import { asRecord, asString, optionalBoolean } from './parse.ts';
import {
  DEFAULT_DENSE_MODEL,
  DEFAULT_SPARSE_MODEL,
  DEFAULT_TEXT_FIELD,
  type IndexInfo,
  type IndexSpec,
} from './types.ts';

export interface NormalizedIndexSpec {
  readonly name: string;
  readonly textField: string;
  readonly denseModel: string;
  readonly sparseModel: string;
  readonly cloud: 'aws' | 'gcp' | 'azure';
  readonly region: string;
}

const INDEX_NAME = /^[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?$/;
const FIELD_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export function normalizeIndexSpec(spec: IndexSpec): NormalizedIndexSpec {
  const name = spec.name;
  if (!INDEX_NAME.test(name)) {
    throw new PineconeError('invalid_input', 'nombre de índice inválido (a-z, 0-9, guiones; 1-45 caracteres)');
  }
  const textField = spec.textField ?? DEFAULT_TEXT_FIELD;
  if (!FIELD_NAME.test(textField) || textField.startsWith('_')) {
    throw new PineconeError('invalid_input', 'nombre de campo de texto inválido');
  }
  const region = spec.region ?? 'us-east-1';
  if (region === '') throw new PineconeError('invalid_input', 'region inválida');
  return {
    name,
    textField,
    denseModel: spec.denseModel ?? DEFAULT_DENSE_MODEL,
    sparseModel: spec.sparseModel ?? DEFAULT_SPARSE_MODEL,
    cloud: spec.cloud ?? 'aws',
    region,
  };
}

export function buildCreateIndexBody(spec: IndexSpec): Record<string, unknown> {
  const normalized = normalizeIndexSpec(spec);
  return {
    name: normalized.name,
    deployment: {
      deployment_type: 'managed',
      cloud: normalized.cloud,
      region: normalized.region,
    },
    schema: {
      fields: {
        [normalized.textField]: {
          type: 'string',
          full_text_search: {},
          embed: { model: normalized.denseModel },
          sparse_embed: { model: normalized.sparseModel },
        },
      },
    },
    read_capacity: { mode: 'OnDemand' },
    deletion_protection: 'disabled',
  };
}

export function parseIndexInfo(raw: unknown): IndexInfo {
  const root = asRecord(raw, 'index');
  const status = asRecord(root['status'], 'index.status');
  const schema = asRecord(root['schema'], 'index.schema');
  const ready = optionalBoolean(status['ready'], 'index.status.ready');
  if (ready === null) throw new PineconeError('parse', 'index.status.ready ausente');
  return {
    name: asString(root['name'], 'index.name'),
    host: asString(root['host'], 'index.host'),
    ready,
    state: asString(status['state'], 'index.status.state'),
    fields: asRecord(schema['fields'], 'index.schema.fields'),
  };
}

export function parseIndexList(raw: unknown): readonly IndexInfo[] {
  const root = asRecord(raw, 'index list');
  const indexes = root['indexes'];
  if (!Array.isArray(indexes)) throw new PineconeError('parse', 'indexes ausente');
  return indexes.map((item) => parseIndexInfo(item));
}

/** Compara solo lo que este módulo necesita: el campo de texto y sus modelos. */
export function assertSchemaCompatible(info: IndexInfo, spec: IndexSpec): void {
  const normalized = normalizeIndexSpec(spec);
  const rawField = info.fields[normalized.textField];
  if (rawField === undefined) {
    throw new PineconeError('schema_mismatch', `el índice ${info.name} no declara el campo ${normalized.textField}`);
  }
  const field = asRecord(rawField, `schema.fields.${normalized.textField}`);
  if (field['type'] !== 'string') {
    throw new PineconeError('schema_mismatch', `el campo ${normalized.textField} no es de tipo string`);
  }
  const dense = field['embed'];
  const sparse = field['sparse_embed'];
  if (dense === undefined || sparse === undefined) {
    throw new PineconeError('schema_mismatch', `el campo ${normalized.textField} no tiene embeddings integrados`);
  }
  const denseModel = asRecord(dense, 'embed')['model'];
  const sparseModel = asRecord(sparse, 'sparse_embed')['model'];
  if (denseModel !== normalized.denseModel || sparseModel !== normalized.sparseModel) {
    throw new PineconeError(
      'schema_mismatch',
      `modelos del índice incompatibles: ${String(denseModel)} / ${String(sparseModel)}`,
    );
  }
}

export function validateNamespace(namespace: string): string {
  if (namespace === '' || namespace.length > 512 || /[\x00-\x1f\x7f]/.test(namespace)) {
    throw new PineconeError('invalid_input', 'namespace inválido');
  }
  return namespace;
}
