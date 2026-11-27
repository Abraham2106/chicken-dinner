import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createManualClock } from '../src/testing.ts';
import {
  createLogger,
  formatJsonLine,
  formatPretty,
  jsonLinesSink,
  memorySink,
  type LogRecord,
} from '../src/logger.ts';

describe('logger', () => {
  it('filtra por umbral y silent no emite nada', () => {
    const memory = memorySink();
    const logger = createLogger({ sinks: [memory.sink], threshold: 'warn' });
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    assert.deepEqual(
      memory.records().map((r) => r.msg),
      ['w', 'e'],
    );

    const silent = memorySink();
    const quiet = createLogger({ sinks: [silent.sink], threshold: 'silent' });
    quiet.error('nada');
    assert.equal(silent.records().length, 0);
    assert.equal(quiet.isEnabled('error'), false);
  });

  it('child hereda sinks y bindings, y los campos de la llamada prevalecen', () => {
    const memory = memorySink();
    const clock = createManualClock(1000);
    const root = createLogger({ sinks: [memory.sink], clock, bindings: { service: 'core', region: 'eu' } });
    const child = root.child({ region: 'us', job: 7 });
    child.info('hola', { job: 8 });
    const [record] = memory.records();
    assert.equal(record?.time, 1000);
    assert.equal(record?.level, 'info');
    assert.deepEqual(record?.fields, { service: 'core', region: 'us', job: 8 });
  });

  it('redacta los campos antes de llegar a los sinks', () => {
    const memory = memorySink();
    const logger = createLogger({ sinks: [memory.sink], bindings: { apiKey: 'k' } });
    logger.info('login', { password: 'hunter2', user: 'ana', meta: { refreshToken: 'r' } });
    assert.deepEqual(memory.records()[0]?.fields, {
      apiKey: '[REDACTED]',
      password: '[REDACTED]',
      user: 'ana',
      meta: { refreshToken: '[REDACTED]' },
    });
  });

  it('un sink que lanza no afecta a los demás ni al llamador', () => {
    const memory = memorySink();
    const failures: unknown[] = [];
    const logger = createLogger({
      sinks: [
        () => {
          throw new Error('disco lleno');
        },
        memory.sink,
      ],
      onSinkError: (error) => failures.push(error),
    });
    assert.doesNotThrow(() => logger.info('x'));
    assert.equal(memory.records().length, 1);
    assert.equal(failures.length, 1);
  });

  it('memorySink acota el buffer', () => {
    const memory = memorySink({ limit: 2 });
    const logger = createLogger({ sinks: [memory.sink] });
    logger.info('a');
    logger.info('b');
    logger.info('c');
    assert.deepEqual(
      memory.records().map((r) => r.msg),
      ['b', 'c'],
    );
    memory.clear();
    assert.equal(memory.records().length, 0);
    assert.throws(() => memorySink({ limit: 0 }), TypeError);
  });

  it('jsonLinesSink escribe una línea JSON por registro', () => {
    const lines: string[] = [];
    const logger = createLogger({ sinks: [jsonLinesSink((chunk) => lines.push(chunk))], clock: createManualClock(0) });
    logger.warn('cuidado', { n: 1n });
    assert.equal(lines.length, 1);
    assert.ok(lines[0]?.endsWith('\n'));
    assert.deepEqual(JSON.parse(lines[0] ?? '{}'), {
      time: '1970-01-01T00:00:00.000Z',
      level: 'warn',
      msg: 'cuidado',
      fields: { n: '1' },
    });
  });

  it('formatPretty incluye nivel, mensaje y campos', () => {
    const record: LogRecord = { time: 0, level: 'error', msg: 'falló', fields: { code: 'x', n: 2 } };
    assert.equal(formatPretty(record), '1970-01-01T00:00:00.000Z ERROR falló code=x n=2');
    assert.equal(
      formatJsonLine(record),
      '{"time":"1970-01-01T00:00:00.000Z","level":"error","msg":"falló","fields":{"code":"x","n":2}}',
    );
  });

  it('rechaza umbrales desconocidos', () => {
    assert.throws(() => createLogger({ threshold: 'verbose' as 'info' }), TypeError);
  });
});
