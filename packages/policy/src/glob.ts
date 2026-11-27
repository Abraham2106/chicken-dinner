// Matcher de patrones glob propio (sin regex del usuario, sin dependencias).
// '*' cubre cualquier secuencia que no cruce el separador; '**' sí lo cruza; '?' un
// carácter que no sea separador. Con separator '.' sirve para hosts: '*.ejemplo.com'
// cubre 'a.ejemplo.com' pero no 'a.b.ejemplo.com'.
// La coincidencia simula un autómata sobre los tokens: O(n·m), sin backtracking exponencial.

export interface GlobOptions {
  separator?: string;
  caseInsensitive?: boolean;
}

export type GlobMatcher = (text: string) => boolean;

type Token =
  | { kind: 'char'; char: string }
  | { kind: 'one' }
  | { kind: 'star'; crossSeparator: boolean };

export function compileGlob(pattern: string, options: GlobOptions = {}): GlobMatcher {
  const separator = options.separator ?? '';
  const fold = (s: string): string => (options.caseInsensitive === true ? s.toLowerCase() : s);
  const tokens = tokenize(fold(pattern));
  return (text: string): boolean => simulate(tokens, Array.from(fold(text)), separator);
}

export function globMatch(pattern: string, text: string, options: GlobOptions = {}): boolean {
  return compileGlob(pattern, options)(text);
}

function tokenize(pattern: string): Token[] {
  const chars = Array.from(pattern);
  const tokens: Token[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === '*') {
      let cross = false;
      while (chars[i + 1] === '*') {
        cross = true;
        i++;
      }
      const last = tokens[tokens.length - 1];
      if (last !== undefined && last.kind === 'star') {
        last.crossSeparator = last.crossSeparator || cross;
      } else {
        tokens.push({ kind: 'star', crossSeparator: cross });
      }
    } else if (c === '?') {
      tokens.push({ kind: 'one' });
    } else if (c !== undefined) {
      tokens.push({ kind: 'char', char: c });
    }
  }
  return tokens;
}

// Añade a `states` los estados alcanzables por estrellas que aceptan vacío.
function closure(states: boolean[], tokens: Token[]): void {
  for (let j = 0; j < tokens.length; j++) {
    const token = tokens[j];
    if (states[j] === true && token !== undefined && token.kind === 'star') states[j + 1] = true;
  }
}

function simulate(tokens: Token[], text: string[], separator: string): boolean {
  let states: boolean[] = new Array<boolean>(tokens.length + 1).fill(false);
  states[0] = true;
  closure(states, tokens);
  for (const ch of text) {
    const next: boolean[] = new Array<boolean>(tokens.length + 1).fill(false);
    let alive = false;
    for (let j = 0; j < tokens.length; j++) {
      if (states[j] !== true) continue;
      const token = tokens[j];
      if (token === undefined) continue;
      if (token.kind === 'char') {
        if (token.char === ch) {
          next[j + 1] = true;
          alive = true;
        }
      } else if (token.kind === 'one') {
        if (ch !== separator) {
          next[j + 1] = true;
          alive = true;
        }
      } else if (token.crossSeparator || ch !== separator) {
        next[j] = true;
        alive = true;
      }
    }
    if (!alive) return false;
    closure(next, tokens);
    states = next;
  }
  return states[tokens.length] === true;
}
