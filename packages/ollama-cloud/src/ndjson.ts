// Decodificación incremental NDJSON/SSE y troceo de lecturas largas por tiempo.
// Docs streaming NDJSON: https://docs.ollama.com/api/streaming
// Docs errores dentro del stream: https://docs.ollama.com/api/errors
// Docs SSE de compatibilidad OpenAI: https://docs.ollama.com/api/openai-compatibility
// Docs prefijo/caché: https://ollama.com/blog/open-models-long-horizon-agents

import { isRecord, OllamaError, type JsonRecord } from './errors.ts';
import type { TimeSlice, TimedEvent } from './types.ts';

export class NdjsonDecoder {
  private decoder = new TextDecoder();
  private buffer = '';

  push(bytes: Uint8Array): string[] {
    this.buffer += this.decoder.decode(bytes, { stream: true });
    const lines: string[] = [];
    let at = this.buffer.indexOf('\n');
    while (at >= 0) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (line.length > 0) lines.push(line);
      at = this.buffer.indexOf('\n');
    }
    return lines;
  }

  finish(): string | undefined {
    this.buffer += this.decoder.decode();
    const line = this.buffer.trim();
    this.buffer = '';
    return line.length > 0 ? line : undefined;
  }
}

export class SseDecoder {
  private decoder = new TextDecoder();
  private buffer = '';

  push(bytes: Uint8Array): string[] {
    this.buffer = (this.buffer + this.decoder.decode(bytes, { stream: true })).replace(/\r\n/g, '\n');
    const frames: string[] = [];
    let at = this.buffer.indexOf('\n\n');
    while (at >= 0) {
      const frame = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 2);
      const payload = dataOf(frame);
      if (payload !== undefined) frames.push(payload);
      at = this.buffer.indexOf('\n\n');
    }
    return frames;
  }

  finish(): string | undefined {
    this.buffer += this.decoder.decode().replace(/\r\n/g, '\n');
    const payload = dataOf(this.buffer);
    this.buffer = '';
    return payload;
  }
}

function dataOf(frame: string): string | undefined {
  const parts: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('data:')) parts.push(line.slice(5).trimStart());
  }
  return parts.length === 0 ? undefined : parts.join('\n');
}

export function parseJsonLine(line: string, context = 'respuesta'): JsonRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (cause) {
    throw new OllamaError('protocol', `${context}: JSON inválido`, { cause });
  }
  if (!isRecord(parsed)) throw new OllamaError('protocol', `${context}: se esperaba un objeto JSON`);
  const error = parsed['error'];
  if (typeof error === 'string' && error.length > 0) {
    throw new OllamaError('stream', `error en el stream: ${error}`);
  }
  if (isRecord(error)) {
    const message = typeof error['message'] === 'string' ? error['message'] : 'error del proveedor';
    throw new OllamaError('stream', `error en el stream: ${message}`);
  }
  return parsed;
}

// Un stream que termina sin el evento final `done` no es una respuesta válida:
// se lanza en vez de devolver el texto parcial como si estuviera completo.
export function assertStreamDone(sawDone: boolean): void {
  if (!sawDone) throw new OllamaError('stream', 'el stream terminó sin evento final done');
}

export interface TimeSlicerOptions {
  readonly sliceMs: number;
}

// Agrupa eventos ya fechados en ventanas de tiempo. Las lecturas largas se
// entregan en trozos de como máximo sliceMs; un hueco mayor que el presupuesto
// se marca como 'gap' en vez de mezclarlo silenciosamente con la ventana anterior.
export class TimeSlicer<T> {
  private readonly sliceMs: number;
  private current: TimedEvent<T>[] = [];
  private startMs = 0;
  private endMs = 0;
  private lastMs = 0;

  constructor(options: TimeSlicerOptions) {
    if (!Number.isFinite(options.sliceMs) || options.sliceMs <= 0) {
      throw new OllamaError('invalid_request', 'sliceMs debe ser finito y mayor que cero');
    }
    this.sliceMs = options.sliceMs;
  }

  push(event: TimedEvent<T>): TimeSlice<T> | null {
    if (this.current.length === 0) {
      this.current = [event];
      this.startMs = event.elapsedMs;
      this.endMs = event.elapsedMs;
      this.lastMs = event.elapsedMs;
      return null;
    }
    if (event.elapsedMs - this.startMs >= this.sliceMs) {
      const reason = event.elapsedMs - this.lastMs > this.sliceMs ? 'gap' : 'budget';
      const slice: TimeSlice<T> = {
        events: this.current,
        startMs: this.startMs,
        endMs: this.endMs,
        reason,
      };
      this.current = [event];
      this.startMs = event.elapsedMs;
      this.endMs = event.elapsedMs;
      this.lastMs = event.elapsedMs;
      return slice;
    }
    this.current.push(event);
    this.endMs = event.elapsedMs;
    this.lastMs = event.elapsedMs;
    return null;
  }

  flush(): TimeSlice<T> | null {
    if (this.current.length === 0) return null;
    const slice: TimeSlice<T> = {
      events: this.current,
      startMs: this.startMs,
      endMs: this.endMs,
      reason: 'end',
    };
    this.current = [];
    return slice;
  }
}

export function groupByTime<T>(events: readonly TimedEvent<T>[], sliceMs: number): TimeSlice<T>[] {
  const slicer = new TimeSlicer<T>({ sliceMs });
  const slices: TimeSlice<T>[] = [];
  for (const event of events) {
    const ready = slicer.push(event);
    if (ready !== null) slices.push(ready);
  }
  const last = slicer.flush();
  if (last !== null) slices.push(last);
  return slices;
}

// Los fragmentos se normalizan para que cada renglón tenga una razón de corte
// explícita. Un stream con error se propaga antes de llegar aquí.
export function isDoneRecord(record: JsonRecord): boolean {
  return record['done'] === true;
}
