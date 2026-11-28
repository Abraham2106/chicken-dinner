// Errores tipados del cliente. Ningún fallo de la API se convierte en "no",
// en cadena vacía ni en lista vacía: siempre se lanza un OllamaError con código.
// Docs: https://docs.ollama.com/api/errors
// Docs: https://docs.ollama.com/api (base URLs de nube y local)
// Gateway: https://ollama.com/blog/fly-io-sprites

export const OLLAMA_ERROR_CODES = [
  'invalid_request',
  'auth',
  'not_found',
  'rate_limited',
  'server',
  'transport',
  'protocol',
  'stream',
  'no_route',
] as const;

export type OllamaErrorCode = (typeof OLLAMA_ERROR_CODES)[number];

export interface OllamaErrorOptions {
  cause?: unknown;
  status?: number;
}

export class OllamaError extends Error {
  readonly code: OllamaErrorCode;
  readonly status: number | null;

  constructor(code: OllamaErrorCode, message: string, options: OllamaErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'OllamaError';
    this.code = code;
    this.status = options.status ?? null;
  }
}

export function isOllamaError(error: unknown, code?: OllamaErrorCode): error is OllamaError {
  return error instanceof OllamaError && (code === undefined || error.code === code);
}

// Los códigos HTTP documentados se traducen a códigos estables. Un 401/403
// nunca se interpreta como "sin resultados": es un fallo de autenticación.
export function errorCodeForStatus(status: number): OllamaErrorCode {
  if (status === 400 || status === 422) return 'invalid_request';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'protocol';
}

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Extrae el mensaje de {"error": "..."} (API nativa) o de
// {"error": {"message": "..."}} (compatibilidad OpenAI), sin incluir nunca
// cabeceras ni el cuerpo de la petición, que podrían contener credenciales.
export function apiErrorMessage(text: string): string | undefined {
  if (text.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const error = parsed['error'];
  if (typeof error === 'string' && error.length > 0) return error;
  if (isRecord(error) && typeof error['message'] === 'string') return error['message'];
  return undefined;
}

export function errorFromResponse(status: number, text: string): OllamaError {
  const detail = apiErrorMessage(text);
  const suffix = detail === undefined ? '' : `: ${detail}`;
  return new OllamaError(errorCodeForStatus(status), `HTTP ${status}${suffix}`, { status });
}
