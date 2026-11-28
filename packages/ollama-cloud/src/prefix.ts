// Ayudante de prefijo estable para aprovechar la caché KV de Ollama Cloud.
// Docs: https://ollama.com/blog/open-models-long-horizon-agents
//   "la caché coincide desde el principio hasta el primer token distinto";
//   el contenido fijo va primero y lo nuevo se añade al final; fechas, git
//   status ni esfuerzo de razonamiento deben cambiar en la cabecera.
// Docs API chat: https://docs.ollama.com/api/chat

import { createHash } from 'node:crypto';
import { OllamaError } from './errors.ts';
import type { ChatMessage } from './types.ts';

export interface StablePrefix {
  readonly messages: readonly ChatMessage[];
  readonly id: string;
}

function assertMessages(messages: readonly ChatMessage[]): void {
  if (messages.length === 0) throw new OllamaError('invalid_request', 'el prefijo no puede estar vacío');
  for (const message of messages) {
    if (typeof message.content !== 'string' || typeof message.role !== 'string') {
      throw new OllamaError('invalid_request', 'mensaje de prefijo inválido');
    }
  }
}

// Identificador del prefijo.Se usa como clave de sesión/cache en el llamador
// (no se envía a la API: no es un parámetro documentado).
export function prefixId(messages: readonly ChatMessage[]): string {
  assertMessages(messages);
  return createHash('sha256').update(JSON.stringify(messages), 'utf8').digest('hex');
}

export function createStablePrefix(messages: readonly ChatMessage[]): StablePrefix {
  assertMessages(messages);
  const copy = messages.map((message) => ({ ...message }));
  return { messages: copy, id: prefixId(copy) };
}

// Solo se añade al final: el prefijo original permanece byte a byte idéntico.
export function appendTurn(
  prefix: StablePrefix,
  ...messages: readonly ChatMessage[]
): readonly ChatMessage[] {
  if (messages.length === 0) throw new OllamaError('invalid_request', 'no hay mensajes nuevos');
  for (const message of messages) {
    if (typeof message.content !== 'string' || typeof message.role !== 'string') {
      throw new OllamaError('invalid_request', 'mensaje nuevo inválido');
    }
  }
  return [...prefix.messages, ...messages];
}

export function assertSamePrefix(prefix: StablePrefix, expectedId: string): void {
  if (prefixId(prefix.messages) !== expectedId) {
    throw new OllamaError('invalid_request', 'el prefijo cambió; la caché KV se perdería');
  }
}

// Recorte explícito de lecturas largas: el modelo debe saber que faltan
// líneas para poder pedir el rango correcto en vez de actuar sobre un texto
// que cree completo.
export function truncateWithNotice(text: string, maxLines: number): string {
  if (!Number.isInteger(maxLines) || maxLines < 1) {
    throw new OllamaError('invalid_request', 'maxLines debe ser entero >= 1');
  }
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  const shown = lines.slice(0, maxLines).join('\n');
  return `${shown}\n[... líneas 1-${maxLines} de ${lines.length}; pide otro rango para ver el resto]`;
}
