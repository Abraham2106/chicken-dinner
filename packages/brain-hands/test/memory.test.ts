import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrainHandsError } from '../src/errors.ts';
import { MemoryMachineProvider } from '../src/memory.ts';
import { createManualClock } from '../src/testing.ts';

test('memory: exec falla explícitamente si no se configura handler', async () => {
  const provider = new MemoryMachineProvider({ clock: createManualClock() });
  const hands = await provider.create({ name: 'manos-sin-handler', role: 'hands', ttlMs: 5_000 });

  await assert.rejects(
    () => provider.exec(hands.id, { argv: ['node', 'agent.js'] }),
    (error: unknown) => error instanceof BrainHandsError &&
      error.code === 'provider_failed' &&
      error.message === 'no hay execHandler configurado',
  );
});
