import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostTrace } from '../src/host.ts';
import { labelHttpResponse } from '../src/transport.ts';

test('HTTP etiqueta el socket y conserva el origen más débil sin mutar la respuesta guardada', () => {
  const trace: HostTrace = {
    interactionId: 'id', status: 'completed', origin: 'simulated',
    steps: [{ name: 'Reasons', origin: 'seeded', result: 'ok', cause: 'fixture' },
      { name: 'Responds', origin: 'simulated', result: 'ok', cause: 'directo' }],
  };
  for (const address of ['127.0.0.2', '::1', '::ffff:127.0.0.1', undefined]) {
    assert.equal(labelHttpResponse(trace, address).origin, 'simulated');
  }
  const remote = labelHttpResponse(trace, '192.0.2.1');
  assert.equal(remote.steps[1]?.origin, 'real');
  assert.equal(remote.origin, 'seeded');
  assert.equal(trace.steps[1]?.origin, 'simulated');
  assert.equal(labelHttpResponse({ ...trace, steps: [{ ...trace.steps[0]!, origin: 'real' }, trace.steps[1]!] }, '192.0.2.1').origin, 'real');
});
