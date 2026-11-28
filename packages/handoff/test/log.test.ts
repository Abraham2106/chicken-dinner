// "Bitácora acotada": la bitácora completa vive en el relevo, pero el brief
// solo lleva la última entrada y un puntero; el límite se valida, no se recorta
// en silencio.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, diffHandoffs, toBrief, validateHandoff, verifyBrief } from '../src/index.ts';
import { fixtureHandoff } from '../src/testing.ts';
import type { LogEntry } from '../src/index.ts';

const ENTRIES: readonly LogEntry[] = [
  { at: '2026-11-27T00:00:00.000Z', text: 'primera entrada' },
  { at: '2026-11-27T00:01:00.000Z', text: 'segunda entrada' },
  { at: '2026-11-27T00:02:00.000Z', text: 'tercera entrada' },
];

describe('bitácora acotada', () => {
  it('acepta hasta 500 entradas y rechaza la 501 con un issue tipado', () => {
    const base = fixtureHandoff();
    const entries = Array.from({ length: LIMITS.maxLogEntries }, () => ({
      at: '2026-11-27T00:00:00.000Z',
      text: 'entrada',
    }));
    assert.equal(validateHandoff({ ...base, log: entries }).ok, true);
    const result = validateHandoff({ ...base, log: [...entries, entries[0]!] });
    assert.equal(result.ok, false);
    if (result.ok) assert.fail('se esperaba el exceso de entradas');
    assert.ok(result.issues.some((issue) => issue.path === 'log' && issue.code === 'too_long'));
  });

  it('valida fecha y longitud de cada entrada', () => {
    const result = validateHandoff({
      ...fixtureHandoff(),
      log: [
        { at: 'ayer', text: 'fecha rota' },
        { at: '2026-11-27T00:00:00.000Z', text: 'x'.repeat(LIMITS.maxTextChars + 1) },
      ],
    });
    assert.equal(result.ok, false);
    if (result.ok) assert.fail('se esperaban entradas inválidas');
    const paths = result.issues.map((issue) => `${issue.path}:${issue.code}`);
    assert.ok(paths.includes('log[0].at:pattern'));
    assert.ok(paths.includes('log[1].text:too_long'));
  });

  it('el brief lleva solo la última entrada y el puntero a la bitácora completa', () => {
    const handoff = fixtureHandoff({ id: 'log-relay', log: ENTRIES });
    const brief = toBrief(handoff).text;
    assert.ok(brief.includes('LAST 2026-11-27T00:02:00.000Z tercera entrada\n'));
    assert.ok(brief.includes('FULL log-relay log=3'));
    assert.ok(!brief.includes('primera entrada'));
    assert.ok(!brief.includes('segunda entrada'));
  });

  it('includeLastLog=false omite la entrada sin tocar el resto del brief', () => {
    const handoff = fixtureHandoff({ log: ENTRIES });
    const full = toBrief(handoff);
    const core = toBrief(handoff, { includeLastLog: false });
    assert.ok(full.text.includes('LAST '));
    assert.ok(!core.text.includes('LAST '));
    assert.ok(core.text.includes('WHO Agente A'));
    assert.deepEqual(core.included, ['core']);
    assert.deepEqual(full.included, ['core', 'last_log']);
  });

  it('si la última entrada no cabe, se omite sin romper el brief mínimo', () => {
    const handoff = fixtureHandoff({ log: ENTRIES });
    const brief = toBrief(handoff, {
      maxTokens: 20,
      countTokens: (text) => (text.includes('LAST ') ? 100 : 10),
    });
    assert.equal(brief.tokens, 10);
    assert.deepEqual(brief.included, ['core']);
    assert.ok(!brief.text.includes('LAST '));
  });

  it('verifyBrief distingue la bitácora presente de la ausente', () => {
    const handoff = fixtureHandoff({ log: ENTRIES });
    const withLog = verifyBrief(toBrief(handoff).text, handoff, { requireLastLog: true });
    assert.equal(withLog.complete, true);
    assert.equal(withLog.checks.find((check) => check.id === 'last_log')?.passed, true);
    const withoutLog = verifyBrief(toBrief(handoff, { includeLastLog: false }).text, handoff, {
      requireLastLog: true,
    });
    assert.equal(withoutLog.complete, false);
    assert.equal(withoutLog.checks.find((check) => check.id === 'last_log')?.passed, false);
  });

  it('el diff de bitácora solo muestra entradas nuevas', () => {
    const before = fixtureHandoff({ id: 'log-relay', log: ENTRIES.slice(0, 2) });
    const after = fixtureHandoff({ id: 'log-relay', log: ENTRIES });
    const diff = diffHandoffs(before, after);
    assert.deepEqual(diff.log, [ENTRIES[2]!]);
    const same = diffHandoffs(before, before);
    assert.deepEqual(same.log, []);
    assert.equal(same.checksumBefore, same.checksumAfter);
    assert.notEqual(diff.checksumBefore, diff.checksumAfter);
  });
});
