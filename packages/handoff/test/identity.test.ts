// "Quién soy": la identidad del agente y su objetivo viajan en el brief chico,
// sin transcritos ni secretos, y la verificación es determinista.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  briefSafe,
  checkCompleteness,
  coreBriefLines,
  createHandoff,
  estimateTokens,
  isHandoffError,
  makeChecklist,
  normalizeInline,
  redactSecrets,
  toBrief,
  verifyBrief,
} from '../src/index.ts';
import { createManualClock, fixtureHandoff } from '../src/testing.ts';

describe('quién soy', () => {
  it('createHandoff rellena schema, timestamps y lista de secciones', () => {
    const clock = createManualClock('2026-11-27T10:00:00.000Z');
    const handoff = createHandoff(
      {
        identity: { name: 'Agente B', role: 'revisor', model: 'modelo-y' },
        objective: 'Revisar el relevo',
        status: { phase: 'inicio', summary: 'sin trabajo previo' },
      },
      { id: 'ident-1', now: clock.now },
    );
    assert.equal(handoff.schema, 'handoff/v1');
    assert.equal(handoff.id, 'ident-1');
    assert.equal(handoff.parent, null);
    assert.equal(handoff.createdAt, '2026-11-27T10:00:00.000Z');
    assert.equal(handoff.updatedAt, handoff.createdAt);
    assert.deepEqual(handoff.log, []);
    assert.deepEqual(handoff.pending, []);
    assert.deepEqual(handoff.decisions, []);
    assert.deepEqual(handoff.risks, []);
    assert.deepEqual(handoff.evidence, []);
  });

  it('el reloj manual es independiente del reloj del sistema', () => {
    const clock = createManualClock();
    assert.equal(clock.now().toISOString(), '2026-11-27T00:00:00.000Z');
    clock.advance(60_000);
    assert.equal(clock.now().toISOString(), '2026-11-27T00:01:00.000Z');
    clock.set('2026-11-28T00:00:00.000Z');
    assert.equal(clock.now().toISOString(), '2026-11-28T00:00:00.000Z');
    assert.throws(() => clock.set('fecha rota'), /fecha inválida/);
    assert.throws(() => clock.advance(Number.NaN), /ms inválido/);
  });

  it('coreBriefLines incluye las siete secciones en líneas cortas', () => {
    const lines = coreBriefLines(fixtureHandoff());
    assert.equal(lines[0], 'HANDOFF relay-001 parent=none schema=handoff/v1');
    assert.equal(lines[1], 'WHO Agente A / investigador / modelo-x');
    assert.equal(lines[2], 'GOAL Terminar el relevo y dejar el siguiente paso documentado');
    assert.equal(lines[3], 'STATE [en curso] Esquema listo; falta verificar el brief');
    assert.ok(lines.some((line) => line.startsWith('OPEN high p1:')));
    assert.ok(lines.some((line) => line.startsWith('DEC d1:')));
    assert.ok(lines.some((line) => line.startsWith('RISK high r1:')));
    assert.ok(lines.some((line) => line.startsWith('EVID docs/ARCHITECTURE.md')));
    assert.ok(lines.some((line) => line.startsWith('FULL relay-001 log=1')));
  });

  it('toBrief entrega el texto mínimo y un conteo reproducible', () => {
    const handoff = fixtureHandoff();
    const brief = toBrief(handoff);
    assert.ok(brief.text.includes('WHO Agente A / investigador / modelo-x'));
    assert.ok(brief.text.endsWith('\n'));
    assert.ok(brief.tokens <= brief.budget);
    assert.equal(brief.budget, 800);
    assert.deepEqual(brief.included, ['core', 'last_log']);
    assert.deepEqual(toBrief(handoff, { includeLastLog: false }).included, ['core']);
  });

  it('el presupuesto se mide sobre el texto final, incluido el salto de línea', () => {
    const handoff = fixtureHandoff();
    const exact = (text: string): number => text.length;
    const minimal = exact(toBrief(handoff, { countTokens: exact, includeLastLog: false }).text);
    const limit = toBrief(handoff, { maxTokens: minimal, countTokens: exact });
    assert.equal(limit.tokens, minimal);
    assert.ok(limit.tokens <= limit.budget);
    assert.throws(
      () => toBrief(handoff, { maxTokens: minimal - 1, countTokens: exact }),
      (error: unknown) => isHandoffError(error, 'brief_budget'),
    );
  });

  it('el brief no arrastra secretos y avisa de la redacción', () => {
    const handoff = fixtureHandoff({
      identity: { name: 'Analista api_key=abc123XYZ', role: 'revisor' },
    });
    const text = toBrief(handoff).text;
    assert.ok(!text.includes('abc123XYZ'));
    assert.ok(text.includes('[REDACTED]'));
    assert.ok(text.split('\n').some((line) => line.startsWith('REDACTED 1')));
    assert.equal(checkCompleteness(handoff).complete, false);
    const failed = checkCompleteness(handoff).checks.find((check) => check.id === 'no_secrets');
    assert.equal(failed?.passed, false);
  });

  it('normaliza espacios, estima tokens y redacta sin devolver el valor original', () => {
    assert.equal(normalizeInline('  hola\n  mundo\t  '), 'hola mundo');
    assert.equal(estimateTokens(''), 0);
    assert.equal(estimateTokens('abcd'), 1);
    assert.equal(estimateTokens('abcde'), 2);
    assert.equal(briefSafe('token=supersecreto'), 'token[REDACTED]');
    assert.equal(redactSecrets('sin secretos').redactions, 0);
    assert.equal(redactSecrets('password=hunter2').redactions, 1);
  });

  it('verifyBrief valida identidad, secciones y ausencia de secretos', () => {
    const handoff = fixtureHandoff();
    const brief = toBrief(handoff).text;
    const checked = verifyBrief(brief, handoff);
    assert.equal(checked.complete, true);
    const withoutIdentity = brief.replace(/^WHO .*\n/m, '');
    const failed = verifyBrief(withoutIdentity, handoff);
    assert.equal(failed.complete, false);
    assert.equal(failed.checks.find((check) => check.id === 'identity')?.passed, false);
    assert.equal(verifyBrief(brief, {}).complete, false);
  });

  it('makeChecklist es complete solo si todas las comprobaciones pasan', () => {
    assert.equal(makeChecklist([]).complete, true);
    assert.equal(
      makeChecklist([
        { id: 'a', label: 'a', passed: true, detail: 'ok' },
        { id: 'b', label: 'b', passed: false, detail: 'mal' },
      ]).complete,
      false,
    );
  });

  it('checkCompleteness acepta una bitácora con evidencia y rechaza un esquema roto', () => {
    const checked = checkCompleteness(fixtureHandoff());
    assert.equal(checked.complete, true);
    assert.equal(checked.checks.length, 12);
    assert.equal(checked.checks.find((item) => item.id === 'identity')?.passed, true);
    assert.equal(checked.checks.find((item) => item.id === 'log')?.passed, true);
    const broken = checkCompleteness({ ...fixtureHandoff(), schema: 'handoff/v2' });
    assert.equal(broken.complete, false);
    assert.equal(broken.checks.find((item) => item.id === 'schema')?.passed, false);
  });
});
