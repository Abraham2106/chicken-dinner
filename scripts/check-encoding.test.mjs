import test from 'node:test';
import assert from 'node:assert/strict';
import { hasMojibake } from './check-encoding.mjs';

test('detects common mojibake and accepts correctly encoded Spanish and arrows', () => {
  for (const text of ['terminÃ³', 'consolidaciÃ³n', 'W â†’ 0.2']) assert.equal(hasMojibake(text), true, text);
  for (const text of ['terminó', 'consolidación', 'W → 0.2']) assert.equal(hasMojibake(text), false, text);
});
