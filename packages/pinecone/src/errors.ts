// Errores tipados del cliente de Pinecone. Un fallo de la API NUNCA se convierte
// en "no" ni en una lista vacía: siempre se lanza PineconeError con un código
// estable. Los mensajes no incluyen cabeceras, URLs completas ni cuerpos crudos,
// para que una llave nunca aparezca en logs o excepciones.
// Formas de error documentadas: https://docs.pinecone.io/reference/api/errors
// y https://docs.pinecone.io/reference/api/2026-07/data-plane/search_documents

import type { Plane } from './types.ts';

export const PINECONE_ERROR_CODES = [
  'invalid_input',
  'invalid_option',
  'auth',
  'not_found',
  'already_exists',
  'schema_mismatch',
  'index_not_ready',
  'rate_limited',
  'timeout',
  'aborted',
  'transport',
  'parse',
  'provenance',
  'api',
] as const;

export type PineconeErrorCode = (typeof PINECONE_ERROR_CODES)[number];

export interface PineconeErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
  readonly apiCode?: string;
  readonly plane?: Plane;
}

export class PineconeError extends Error {
  readonly code: PineconeErrorCode;
  readonly status: number | null;
  readonly apiCode: string | null;
  readonly plane: Plane | null;

  constructor(code: PineconeErrorCode, message: string, options: PineconeErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'PineconeError';
    this.code = code;
    this.status = options.status ?? null;
    this.apiCode = options.apiCode ?? null;
    this.plane = options.plane ?? null;
  }
}

export function isPineconeError(error: unknown, code?: PineconeErrorCode): error is PineconeError {
  return error instanceof PineconeError && (code === undefined || error.code === code);
}

// Mapeo de estados HTTP documentados. 422 es un error de deserialización;
// 409 significa que el recurso ya existe (carrera al crear un índice).
export function errorCodeForStatus(status: number): PineconeErrorCode {
  if (status === 400 || status === 405 || status === 415 || status === 422) return 'invalid_input';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 409) return 'already_exists';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limited';
  return 'api';
}

export interface ApiErrorDetail {
  readonly code: string | null;
  readonly message: string;
}

// Un servidor podría ecoar la credencial en su mensaje. Se recorta antes de
// construir cualquier excepción, para que ningún log pueda filtrarla.
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:pcsk_|sk-|sk-[a-z]+-)[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [redacted]')
    .replace(/\b(token|api[_-]?key|secret|password)=([^\s&]+)/gi, '$1=[redacted]')
    .replace(/[?#].*$/, '');
}

// Acepta las tres formas documentadas: ErrorResponse (control/documentos),
// rpcStatus (operaciones de vectors/namespaces) y texto plano (auth/rate limit).
// El mensaje del servidor se limita a 200 caracteres y nunca se usa un cuerpo
// arbitrario sin parsear como mensaje de error.
export function apiErrorDetail(body: string): ApiErrorDetail {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) return { code: null, message: '' };
    const root = parsed as Record<string, unknown>;
    const nested = typeof root['error'] === 'object' && root['error'] !== null
      ? root['error'] as Record<string, unknown>
      : null;
    const source = nested ?? root;
    const code = typeof source['code'] === 'string' ? source['code'] : null;
    const message = typeof source['message'] === 'string' ? redactSecrets(source['message']).slice(0, 200) : '';
    return { code, message };
  } catch {
    return { code: null, message: '' };
  }
}

/** Lanza para cualquier respuesta no exitosa. Es la única puerta de error HTTP. */
export function assertStatus(status: number, body: string, context: string, plane: Plane): void {
  if (status >= 200 && status < 300) return;
  const detail = apiErrorDetail(body);
  const suffix = detail.message === '' ? '' : `: ${detail.message}`;
  throw new PineconeError(errorCodeForStatus(status), `${context}: HTTP ${status}${suffix}`, {
    status,
    apiCode: detail.code ?? undefined,
    plane,
  });
}

/** Envuelve un fallo de red sin exponer query ni fragmento de la URL. */
export function transportError(context: string, cause: unknown): PineconeError {
  const safeContext = redactSecrets(context);
  return new PineconeError('transport', `${safeContext}: fallo de red`, { cause });
}
