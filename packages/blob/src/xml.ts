// Parser XML mínimo y propio para las respuestas de S3 (ListObjectsV2, errores).
// Soporta: elementos anidados, texto, entidades predefinidas y numéricas, CDATA,
// comentarios, declaración <?xml?> y atributos (se ignoran). No soporta DTD ni namespaces
// como semántica: el prefijo "xmlns" se conserva tal cual en el nombre.

export interface XmlElement {
  name: string;
  children: XmlElement[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x')) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(parseInt(body.slice(1), 10));
    const named = ENTITIES[body];
    return named ?? match;
  });
}

export class XmlParseError extends Error {
  readonly position: number;

  constructor(message: string, position: number) {
    super(`${message} en la posición ${position}`);
    this.name = 'XmlParseError';
    this.position = position;
  }
}

export function parseXml(source: string): XmlElement {
  let pos = 0;
  const root: XmlElement = { name: '#document', children: [], text: '' };
  const stack: XmlElement[] = [root];

  function current(): XmlElement {
    return stack[stack.length - 1]!;
  }

  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) {
      appendText(source.slice(pos));
      break;
    }
    if (lt > pos) appendText(source.slice(pos, lt));
    pos = lt;

    if (source.startsWith('<!--', pos)) {
      const end = source.indexOf('-->', pos + 4);
      if (end === -1) throw new XmlParseError('comentario sin cerrar', pos);
      pos = end + 3;
    } else if (source.startsWith('<![CDATA[', pos)) {
      const end = source.indexOf(']]>', pos + 9);
      if (end === -1) throw new XmlParseError('CDATA sin cerrar', pos);
      current().text += source.slice(pos + 9, end);
      pos = end + 3;
    } else if (source.startsWith('<?', pos)) {
      const end = source.indexOf('?>', pos + 2);
      if (end === -1) throw new XmlParseError('instrucción de procesamiento sin cerrar', pos);
      pos = end + 2;
    } else if (source.startsWith('<!', pos)) {
      const end = source.indexOf('>', pos + 2);
      if (end === -1) throw new XmlParseError('declaración sin cerrar', pos);
      pos = end + 1;
    } else if (source.startsWith('</', pos)) {
      const end = source.indexOf('>', pos + 2);
      if (end === -1) throw new XmlParseError('etiqueta de cierre sin cerrar', pos);
      const name = source.slice(pos + 2, end).trim();
      if (stack.length < 2 || current().name !== name) {
        throw new XmlParseError(`etiqueta de cierre </${name}> no coincide`, pos);
      }
      stack.pop();
      pos = end + 1;
    } else {
      const end = findTagEnd(source, pos);
      if (end === -1) throw new XmlParseError('etiqueta sin cerrar', pos);
      const inner = source.slice(pos + 1, end);
      const selfClosing = inner.endsWith('/');
      const body = selfClosing ? inner.slice(0, -1) : inner;
      const name = body.trim().split(/\s/)[0] ?? '';
      if (name === '') throw new XmlParseError('nombre de etiqueta vacío', pos);
      const element: XmlElement = { name, children: [], text: '' };
      current().children.push(element);
      if (!selfClosing) stack.push(element);
      pos = end + 1;
    }
  }

  if (stack.length !== 1) {
    throw new XmlParseError(`elemento <${current().name}> sin cerrar`, pos);
  }
  const top = root.children[0];
  if (top === undefined) throw new XmlParseError('documento vacío', 0);
  return top;

  // El texto se conserva sin recortar (las claves de objeto pueden tener espacios en los bordes)
  // y se decodifica una sola vez aquí; el CDATA se añade crudo en su rama.
  function appendText(chunk: string): void {
    if (chunk.length > 0) current().text += decodeEntities(chunk);
  }
}

// Busca el ">" que cierra una etiqueta de apertura respetando valores entre comillas.
function findTagEnd(source: string, from: number): number {
  let quote: string | null = null;
  for (let i = from + 1; i < source.length; i++) {
    const ch = source[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

// Primer hijo directo con ese nombre, o undefined.
export function child(node: XmlElement, name: string): XmlElement | undefined {
  return node.children.find((c) => c.name === name);
}

// Todos los hijos directos con ese nombre.
export function childrenNamed(node: XmlElement, name: string): XmlElement[] {
  return node.children.filter((c) => c.name === name);
}

// Texto del primer hijo directo con ese nombre, o undefined.
export function childText(node: XmlElement, name: string): string | undefined {
  return child(node, name)?.text;
}
