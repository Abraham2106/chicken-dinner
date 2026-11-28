// Utilidades de prueba exportadas como "@chicken-dinner/ollama-cloud/testing".
// No contactan la red: construyen bytes, relojes manuales y transportes sobre
// servidores falsos de node:http.
// Docs: https://docs.ollama.com/api/streaming , https://docs.ollama.com/api/openai-compatibility

import type { Clock } from './client.ts';

export interface ManualClock extends Clock {
  advance(ms: number): void;
  set(ms: number): void;
}

export function createManualClock(start = 0): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    set(ms: number): void {
      current = ms;
    },
  };
}

export function ndjsonText(records: readonly unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n';
}

export function sseText(records: readonly unknown[], done = true): string {
  const frames = records.map((record) => `data: ${JSON.stringify(record)}\n\n`).join('');
  return done ? frames + 'data: [DONE]\n\n' : frames;
}

// Trocea un texto en bytes con tamaños dados; permite cortar una línea NDJSON
// por la mitad, como ocurre en la red real.
export async function* byteChunks(text: string, sizes: readonly number[]): AsyncGenerator<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  let index = 0;
  while (offset < bytes.byteLength) {
    const size = sizes[index % sizes.length] ?? 1;
    const chunk = bytes.slice(offset, offset + Math.max(1, size));
    offset += chunk.byteLength;
    index += 1;
    yield chunk;
  }
}
