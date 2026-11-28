// Errores tipados del cliente de Apify. Ningún fallo de la API se convierte en
// "no" ni en lista vacía: todo fallo se lanza como ApifyError con un código estable.
// Referencia de la forma del error: https://docs.apify.com/api/v2
//   {"error":{"type":"...","message":"...","data":{}}}
// Códigos de estado documentados: https://docs.apify.com/api/v2/actor-run-get
// y https://docs.apify.com/api/v2/dataset-items-get

export const APIFY_ERROR_CODES = [
  'invalid_input',
  'invalid_option',
  'auth',
  'not_found',
  'rate_limited',
  'timeout',
  'aborted',
  'transport',
  'parse',
  'api',
] as const;

export type ApifyErrorCode = (typeof APIFY_ERROR_CODES)[number];

export interface ApifyErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
  // error.type del cuerpo de respuesta de Apify, cuando vino en JSON.
  readonly type?: string;
  readonly runId?: string;
}

export class ApifyError extends Error {
  readonly code: ApifyErrorCode;
  readonly status: number | null;
  readonly type: string | null;
  readonly runId: string | null;

  constructor(code: ApifyErrorCode, message: string, options: ApifyErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ApifyError';
    this.code = code;
    this.status = options.status ?? null;
    this.type = options.type ?? null;
    this.runId = options.runId ?? null;
  }
}

export function isApifyError(error: unknown, code?: ApifyErrorCode): error is ApifyError {
  return error instanceof ApifyError && (code === undefined || error.code === code);
}

// Mapeo de estados HTTP a códigos estables. 408 es "run-timeout-exceeded" en la API;
// 405 y 422 son entradas inválidas; 410 se trata como recurso inexistente.
export function errorCodeForStatus(status: number): ApifyErrorCode {
  if (status === 400 || status === 405 || status === 422) return 'invalid_input';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limited';
  return 'api';
}

// Extrae error.type y error.message del cuerpo documentado. Si el cuerpo no es
// JSON no se inventa detalle: el mensaje del servidor no se confía para construir
// datos, solo para informar del fallo.
export function apiErrorDetail(body: string): { type: string | null; message: string } {
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; message?: unknown } };
    const error = parsed?.error;
    const type = typeof error?.type === 'string' ? error.type : null;
    const message = typeof error?.message === 'string' ? error.message : '';
    return { type, message };
  } catch {
    return { type: null, message: '' };
  }
}

// Lanza un ApifyError para cualquier respuesta no exitosa. NUNCA devuelve un
// valor "vacío": el llamador debe decidir qué hacer con el fallo.
export function assertStatus(status: number, body: string, context: string): void {
  if (status >= 200 && status < 300) return;
  const { type, message } = apiErrorDetail(body);
  const suffix = message === '' ? '' : ` (${message})`;
  throw new ApifyError(errorCodeForStatus(status), `${context}: HTTP ${status}${suffix}`, {
    status,
    type: type ?? undefined,
  });
}
