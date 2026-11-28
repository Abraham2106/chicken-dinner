import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOllamaError } from '../src/errors.ts';
import {
  groupByTime,
  NdjsonDecoder,
  parseJsonLine,
  SseDecoder,
  TimeSlicer,
} from '../src/ndjson.ts';
import { byteChunks } from '../src/testing.ts';

test('NdjsonDecoder maneja líneas partidas y CRLF', async () => {
  const decoder = new NdjsonDecoder();
  const text = '{"a":1}\r\n{"b":2}\n';
  const lines: string[] = [];
  for await (const chunk of byteChunks(text, [3, 1, 7])) lines.push(...decoder.push(chunk));
  const tail = decoder.finish();
  if (tail !== undefined) lines.push(tail);
  assert.deepEqual(lines, ['{"a":1}', '{"b":2}']);
});

test('SseDecoder junta tramas partidas', async () => {
  const decoder = new SseDecoder();
  const frames: string[] = [];
  const text = 'data: {"x":1}\r\n\r\ndata: [DONE]\r\n\r\n';
  for await (const chunk of byteChunks(text, [5, 2, 9])) frames.push(...decoder.push(chunk));
  const tail = decoder.finish();
  if (tail !== undefined) frames.push(tail);
  assert.deepEqual(frames, ['{"x":1}', '[DONE]']);
});

test('parseJsonLine lanza stream ante error del proveedor', () => {
  assert.throws(
    () => parseJsonLine('{"error":"modelo caído"}'),
    (error: unknown) => isOllamaError(error, 'stream'),
  );
  assert.throws(
    () => parseJsonLine('no-json'),
    (error: unknown) => isOllamaError(error, 'protocol'),
  );
  assert.deepEqual(parseJsonLine('{"done":true}'), { done: true });
});

test('TimeSlicer trocea por ventana y marca huecos', () => {
  const slicer = new TimeSlicer<number>({ sliceMs: 10 });
  const emitted = [];
  for (const ms of [0, 3, 12, 15, 30]) {
    const slice = slicer.push({ value: ms, elapsedMs: ms });
    if (slice !== null) emitted.push(slice);
  }
  const last = slicer.flush();
  if (last !== null) emitted.push(last);
  assert.deepEqual(emitted.map((slice) => slice.reason), ['budget', 'gap', 'end']);
  assert.deepEqual(emitted.map((slice) => slice.events.length), [2, 2, 1]);
  assert.equal(emitted[1]?.startMs, 12);
});

test('groupByTime conserva todos los eventos y valida sliceMs', () => {
  const events = [0, 5, 11, 16].map((elapsedMs) => ({ value: elapsedMs, elapsedMs }));
  const slices = groupByTime(events, 10);
  assert.equal(slices.reduce((sum, slice) => sum + slice.events.length, 0), 4);
  assert.equal(slices.length, 2);
  assert.throws(
    () => new TimeSlicer<number>({ sliceMs: 0 }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});
