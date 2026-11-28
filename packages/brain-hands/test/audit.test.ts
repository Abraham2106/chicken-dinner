import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryAuditSink, safeCodeDetails, safeEnvDetails, safeExecDetails } from '../src/audit.ts';
import { prepareCode } from '../src/code.ts';

describe('bitácora segura', () => {
  it('registra hashes y longitudes, nunca código ni secretos', () => {
    const secretSource = "const API_KEY = 'sk-llave-del-modelo'; console.log(API_KEY)";
    const artifact = prepareCode({ source: secretSource });
    const result = { exitCode: 0, stdout: 'sk-resultado-secreto', stderr: '', durationMs: 3 };
    const env = { API_TOKEN: 'token-super-secreto' };

    const { sink, events } = createMemoryAuditSink();
    sink.emit({ type: 'hands_created', atMs: 1, runId: 'run-1', details: { ...safeCodeDetails(artifact), ...safeEnvDetails(env) } });
    sink.emit({ type: 'hands_executed', atMs: 2, runId: 'run-1', details: { ...safeExecDetails(result), ...safeEnvDetails(env) } });

    const serialized = JSON.stringify(events);
    assert.ok(!serialized.includes('sk-llave-del-modelo'));
    assert.ok(!serialized.includes('sk-resultado-secreto'));
    assert.ok(!serialized.includes('token-super-secreto'));
    assert.ok(!serialized.includes('API_TOKEN'));
    assert.ok(serialized.includes(artifact.sha256));
    assert.deepEqual(events[0]?.details, {
      language: 'javascript',
      filename: 'agent.js',
      sourceBytes: artifact.bytes,
      sourceSha256: artifact.sha256,
      envCount: 1,
    });
    assert.deepEqual(events[1]?.details, {
      exitCode: 0,
      stdoutBytes: Buffer.byteLength(result.stdout, 'utf8'),
      stderrBytes: 0,
      durationMs: 3,
      envCount: 1,
    });
  });

  it('cuenta variables de entorno sin exponer nombres ni valores', () => {
    assert.deepEqual(safeEnvDetails(), { envCount: 0 });
    assert.deepEqual(safeEnvDetails({ A: '1', B: '2' }), { envCount: 2 });
  });
});
