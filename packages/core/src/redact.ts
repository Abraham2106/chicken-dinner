// Serialización segura: convierte cualquier valor en algo JSON-compatible y
// sustituye por un marcador las claves que parecen secretos. Lo usan el logger
// y CdError.toJSON, así que hay un único punto donde se decide qué no se filtra.

export const REDACTED = '[REDACTED]';

// Claves cuyo nombre normalizado (minúsculas, sin separadores) coincide exactamente.
// "tokens" (contadores de tokens LLM) no entra: solo se redacta el sufijo "token".
const SENSITIVE_EXACT = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'apikey',
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'credential',
  'credentials',
  'privatekey',
  'signature',
  'sessionid',
]);

const SENSITIVE_SUFFIXES = ['password', 'secret', 'apikey', 'token', 'credentials', 'privatekey'];

export function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSensitiveKey(key: string, extraKeys: ReadonlySet<string> = new Set()): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_EXACT.has(normalized) || extraKeys.has(normalized)) return true;
  return SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export interface RedactOptions {
  /** Nombres de claves adicionales a redactar (se comparan normalizados). */
  readonly extraKeys?: readonly string[];
  /** Profundidad máxima antes de truncar. Por defecto 8. */
  readonly maxDepth?: number;
  /** Texto que reemplaza valores sensibles. */
  readonly placeholder?: string;
}

/**
 * Devuelve una copia JSON-compatible de `value`:
 * - bigint y no finitos se convierten a string; Date a ISO; Uint8Array a un resumen.
 * - Map se vuelve objeto y Set un array; los Error se reducen a name/message/code/cause.
 * - Claves sensibles se sustituyen por el placeholder, también dentro de Map.
 * - Ciclos y profundidad excesiva se marcan en vez de lanzar.
 * No modifica la entrada.
 */
export function redact(value: unknown, options: RedactOptions = {}): unknown {
  const extra = new Set((options.extraKeys ?? []).map(normalizeKey));
  const maxDepth = options.maxDepth ?? 8;
  const placeholder = options.placeholder ?? REDACTED;
  const path = new Set<object>();

  const walk = (input: unknown, depth: number): unknown => {
    switch (typeof input) {
      case 'undefined':
      case 'boolean':
      case 'string':
        return input;
      case 'number':
        return Number.isFinite(input) ? input : String(input);
      case 'bigint':
        return input.toString();
      case 'symbol':
        return input.toString();
      case 'function':
        return `[Function ${input.name || 'anonymous'}]`;
      default:
        break;
    }
    if (input === null) return null;
    const obj = input as object;
    if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? 'Invalid Date' : obj.toISOString();
    if (obj instanceof Uint8Array) return `[bytes ${obj.length}]`;
    if (depth >= maxDepth) return '[Truncated]';
    if (path.has(obj)) return '[Circular]';

    path.add(obj);
    try {
      if (obj instanceof Error) {
        const out: Record<string, unknown> = { name: obj.name, message: obj.message };
        const code = (obj as { code?: unknown }).code;
        if (typeof code === 'string') out.code = code;
        if (obj.cause !== undefined) out.cause = walk(obj.cause, depth + 1);
        return out;
      }
      if (Array.isArray(obj)) return obj.map((item) => walk(item, depth + 1));
      if (obj instanceof Set) return [...obj].map((item) => walk(item, depth + 1));
      if (obj instanceof Map) {
        const out: Record<string, unknown> = {};
        for (const [key, item] of obj) {
          const name = String(key);
          out[name] = isSensitiveKey(name, extra) ? placeholder : walk(item, depth + 1);
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(obj)) {
        const item = (obj as Record<string, unknown>)[key];
        if (item === undefined) continue;
        out[key] = isSensitiveKey(key, extra) ? placeholder : walk(item, depth + 1);
      }
      return out;
    } finally {
      path.delete(obj);
    }
  };

  return walk(value, 0);
}
