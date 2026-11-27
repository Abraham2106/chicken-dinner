// Redacción de secretos: detecta tokens comunes (claves con prefijo sk-, tokens de GitHub,
// Slack, claves de acceso de AWS, JWT, Bearer y asignaciones "token=..." ) y los enmascara
// en texto y en objetos anidados. Las claves sensibles de un objeto (password, secret,
// authorization...) se enmascaran aunque su valor no parezca un token.

export type SecretKind =
  | 'openai-key'
  | 'github-token'
  | 'slack-token'
  | 'aws-access-key'
  | 'jwt'
  | 'bearer-token'
  | 'secret-assignment'
  | 'sensitive-key';

export interface SecretMatch {
  kind: SecretKind;
  start: number;
  end: number;
}

interface Detector {
  kind: SecretKind;
  pattern: RegExp;
  // Si es true, solo el sufijo capturado es el secreto (p. ej. el token tras "Bearer ").
  suffixIsSecret: boolean;
}

// Cada patrón termina en el secreto, así que el sufijo capturado es el tramo a enmascarar.
const DETECTORS: readonly Detector[] = [
  {
    kind: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
    suffixIsSecret: false,
  },
  {
    kind: 'openai-key',
    pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
    suffixIsSecret: false,
  },
  {
    kind: 'github-token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})/g,
    suffixIsSecret: false,
  },
  {
    kind: 'slack-token',
    pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
    suffixIsSecret: false,
  },
  {
    kind: 'aws-access-key',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    suffixIsSecret: false,
  },
  {
    kind: 'bearer-token',
    pattern: /\bBearer\s+([A-Za-z0-9._~+/-]+=*)/gi,
    suffixIsSecret: true,
  },
  {
    kind: 'secret-assignment',
    pattern: /\b(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']?([^\s"',;&]{6,})/gi,
    suffixIsSecret: true,
  },
];

const SENSITIVE_KEY = /^(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|authorization|cookie|set-cookie|private[_-]?key|client[_-]?secret)$/i;

export function maskFor(kind: SecretKind): string {
  return `[REDACTED:${kind}]`;
}

// Todas las coincidencias en orden, sin solapes (gana la más temprana y la más larga).
export function findSecrets(text: string): SecretMatch[] {
  const found: SecretMatch[] = [];
  for (const detector of DETECTORS) {
    for (const match of text.matchAll(detector.pattern)) {
      const index = match.index ?? 0;
      const end = index + match[0].length;
      const suffix = match[1];
      const start = detector.suffixIsSecret && suffix !== undefined ? end - suffix.length : index;
      found.push({ kind: detector.kind, start, end });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: SecretMatch[] = [];
  for (const match of found) {
    const last = merged[merged.length - 1];
    if (last === undefined || match.start >= last.end) merged.push(match);
  }
  return merged;
}

export function redactText(text: string): string {
  const matches = findSecrets(text);
  if (matches.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const match of matches) {
    out += text.slice(cursor, match.start) + maskFor(match.kind);
    cursor = match.end;
  }
  return out + text.slice(cursor);
}

export interface RedactOptions {
  // Profundidad máxima antes de truncar. Por omisión 32.
  maxDepth?: number;
}

// Devuelve una copia redactada; el valor original no se modifica.
export function redactValue(value: unknown, options: RedactOptions = {}): unknown {
  const maxDepth = options.maxDepth ?? 32;
  const stack = new Set<object>();

  const walk = (current: unknown, depth: number): unknown => {
    if (typeof current === 'string') return redactText(current);
    if (typeof current !== 'object' || current === null) return current;
    if (current instanceof Date) return new Date(current.getTime());
    if (depth >= maxDepth) return '[TRUNCATED]';
    if (stack.has(current)) return '[CIRCULAR]';
    stack.add(current);
    try {
      if (Array.isArray(current)) return current.map((item: unknown) => walk(item, depth + 1));
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(current)) {
        out[key] = SENSITIVE_KEY.test(key) && child !== undefined && child !== null
          ? maskFor('sensitive-key')
          : walk(child, depth + 1);
      }
      return out;
    } finally {
      stack.delete(current);
    }
  };

  return walk(value, 0);
}
