// Código escrito por el modelo, convertido en un artefacto ejecutable.
// El contenido nunca se registra en logs: solo su hash, tamaño y nombre.

import { createHash } from 'node:crypto';
import { BrainHandsError } from './errors.ts';
import { parentDirectory, safeFileName, validateFilePath } from './paths.ts';

export const CODE_LANGUAGES = ['javascript', 'typescript', 'python', 'shell'] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

export const MAX_SOURCE_BYTES = 64 * 1024;
export const DEFAULT_WORKSPACE_DIR = '/workspace';

export interface CodeInput {
  readonly source: string;
  readonly language?: CodeLanguage;
  readonly filename?: string;
  readonly argv?: readonly string[];
}

export interface CodeArtifact {
  readonly language: CodeLanguage;
  readonly source: string;
  readonly filename: string;
  readonly path: string;
  readonly argv: readonly string[];
  readonly sha256: string;
  readonly bytes: number;
}

export interface PrepareCodeOptions {
  readonly baseDir?: string;
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function defaultFilename(language: CodeLanguage): string {
  if (language === 'python') return 'agent.py';
  if (language === 'shell') return 'agent.sh';
  if (language === 'typescript') return 'agent.ts';
  return 'agent.js';
}

function defaultArgv(language: CodeLanguage, path: string): readonly string[] {
  if (language === 'python') return ['python3', path];
  if (language === 'shell') return ['sh', path];
  return ['node', path];
}

function validateArgv(argv: unknown): readonly string[] {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new BrainHandsError('code_rejected', 'argv debe ser una lista no vacía');
  }
  return argv.map((entry) => {
    if (typeof entry !== 'string' || entry.length === 0 || entry.includes('\0')) {
      throw new BrainHandsError('code_rejected', 'argv contiene un valor no válido');
    }
    return entry;
  });
}

export function prepareCode(input: CodeInput, options: PrepareCodeOptions = {}): CodeArtifact {
  if (typeof input !== 'object' || input === null) {
    throw new BrainHandsError('code_rejected', 'el código del modelo debe ser un objeto');
  }
  const language = input.language ?? 'javascript';
  if (!CODE_LANGUAGES.includes(language)) {
    throw new BrainHandsError('code_rejected', 'lenguaje de código no soportado');
  }
  const source = input.source;
  if (typeof source !== 'string' || source.length === 0 || source.includes('\0')) {
    throw new BrainHandsError('code_rejected', 'el código debe ser texto no vacío');
  }
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MAX_SOURCE_BYTES) {
    throw new BrainHandsError('code_rejected', 'el código excede el tamaño máximo', { details: { bytes } });
  }
  const filename = safeFileName(input.filename ?? defaultFilename(language));
  const baseDir = validateFilePath(options.baseDir ?? DEFAULT_WORKSPACE_DIR);
  const path = `${baseDir === '/' ? '' : baseDir}/${filename}`;
  const argv = input.argv === undefined ? defaultArgv(language, path) : validateArgv(input.argv);
  return {
    language,
    source,
    filename,
    path,
    argv,
    sha256: sha256Text(source),
    bytes,
  };
}

export function isCodeArtifact(value: unknown): value is CodeArtifact {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['source'] === 'string' &&
    typeof candidate['sha256'] === 'string' &&
    typeof candidate['path'] === 'string' &&
    typeof candidate['filename'] === 'string' &&
    Array.isArray(candidate['argv'])
  );
}

export function artifactDirectory(artifact: CodeArtifact): string {
  return parentDirectory(artifact.path);
}

// Un artefacto que viene de fuera se revalida por completo: ni rutas con
// traversal ni hashes que no corresponden al código que se va a ejecutar.
export function validateCodeArtifact(value: CodeArtifact): CodeArtifact {
  if (!isCodeArtifact(value)) {
    throw new BrainHandsError('code_rejected', 'artefacto de código no válido');
  }
  const artifact = value as CodeArtifact;
  if (!CODE_LANGUAGES.includes(artifact.language)) {
    throw new BrainHandsError('code_rejected', 'lenguaje de código no soportado');
  }
  if (typeof artifact.source !== 'string' || artifact.source.length === 0 || artifact.source.includes('\0')) {
    throw new BrainHandsError('code_rejected', 'el código debe ser texto no vacío');
  }
  const bytes = Buffer.byteLength(artifact.source, 'utf8');
  if (bytes > MAX_SOURCE_BYTES || bytes !== artifact.bytes || sha256Text(artifact.source) !== artifact.sha256) {
    throw new BrainHandsError('code_rejected', 'el artefacto no coincide con su código');
  }
  return {
    language: artifact.language,
    source: artifact.source,
    filename: safeFileName(artifact.filename),
    path: validateFilePath(artifact.path),
    argv: validateArgv(artifact.argv),
    sha256: artifact.sha256,
    bytes,
  };
}
