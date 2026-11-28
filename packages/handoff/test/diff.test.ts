// Diff determinista: LCS sobre líneas y deltas por id estable en las listas,
// con comprobación de que las dos entradas sean relevos válidos.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffHandoffs, diffLines, formatDiff, isHandoffError } from '../src/index.ts';
import { fixtureHandoff } from '../src/testing.ts';

describe('diff de relevos', () => {
  it('diffLines marca igualdad, borrado y adición', () => {
    assert.deepEqual(diffLines('a\nb', 'a\nb'), [
      { op: 'equal', text: 'a' },
      { op: 'equal', text: 'b' },
    ]);
    const changed = diffLines('a\nb', 'a\nc');
    assert.deepEqual(changed.filter((line) => line.op !== 'equal'), [
      { op: 'remove', text: 'b' },
      { op: 'add', text: 'c' },
    ]);
    assert.deepEqual(diffLines('a', 'a\nb').filter((line) => line.op === 'add'), [
      { op: 'add', text: 'b' },
    ]);
  });

  it('diffLines rechaza textos por encima del tope', () => {
    const tooLong = Array.from({ length: 513 }, () => 'x').join('\n');
    assert.throws(
      () => diffLines(tooLong, 'x'),
      (error: unknown) => isHandoffError(error, 'invalid_option'),
    );
  });

  it('diffHandoffs detecta cambios de sección con ids estables', () => {
    const before = fixtureHandoff({
      id: 'diff-relay',
      objective: 'objetivo viejo',
      status: { phase: 'en curso', summary: 'resumen viejo' },
      pending: [{ id: 'p1', text: 'tarea vieja', priority: 'high' }],
      evidence: [{ path: 'docs/ARCHITECTURE.md' }],
    });
    const after = fixtureHandoff({
      id: 'diff-relay',
      objective: 'objetivo nuevo',
      status: { phase: 'hecho', summary: 'resumen nuevo' },
      identity: { name: 'Agente B', role: 'revisor' },
      parent: 'otro-relay',
      pending: [
        { id: 'p1', text: 'tarea nueva', priority: 'high' },
        { id: 'p2', text: 'tarea añadida', priority: 'low' },
      ],
      evidence: [{ path: 'docs/MODULOS-HACKSGIVING.md' }],
    });
    const diff = diffHandoffs(before, after);
    assert.equal(diff.from, 'diff-relay');
    assert.equal(diff.to, 'diff-relay');
    assert.ok(diff.objective.some((line) => line.op === 'remove' && line.text === 'objetivo viejo'));
    assert.ok(diff.objective.some((line) => line.op === 'add' && line.text === 'objetivo nuevo'));
    assert.ok(diff.status.some((line) => line.op === 'add' && line.text === 'resumen nuevo'));
    assert.deepEqual(diff.pending.added.map((item) => item.id), ['p2']);
    assert.deepEqual(diff.pending.removed, []);
    assert.deepEqual(diff.pending.changed.map((item) => item.id), ['p1']);
    assert.deepEqual(diff.evidence.added.map((item) => item.path), ['docs/MODULOS-HACKSGIVING.md']);
    assert.deepEqual(diff.evidence.removed.map((item) => item.path), ['docs/ARCHITECTURE.md']);
    assert.equal(diff.identityChanged, true);
    assert.equal(diff.parentChanged, true);
    assert.notEqual(diff.checksumBefore, diff.checksumAfter);
  });

  it('un relevo sin cambios produce un diff vacío y estable', () => {
    const handoff = fixtureHandoff();
    const diff = diffHandoffs(handoff, handoff);
    assert.ok(diff.objective.every((line) => line.op === 'equal'));
    assert.deepEqual(diff.log, []);
    assert.deepEqual(diff.pending.added, []);
    assert.deepEqual(diff.pending.changed, []);
    assert.equal(diff.identityChanged, false);
    assert.equal(diff.parentChanged, false);
    assert.equal(diff.checksumBefore, diff.checksumAfter);
  });

  it('diffHandoffs valida ambas entradas', () => {
    assert.throws(
      () => diffHandoffs(fixtureHandoff(), {}),
      (error: unknown) => isHandoffError(error, 'invalid_handoff'),
    );
  });

  it('formatDiff resume el diff sin transcritos', () => {
    const text = formatDiff(diffHandoffs(fixtureHandoff(), fixtureHandoff({ objective: 'nuevo' })));
    assert.ok(text.includes('DIFF relay-001 -> relay-001'));
    assert.ok(text.includes('GOAL'));
    assert.ok(text.includes('LOG +0'));
    assert.ok(text.includes('SHA1 '));
    assert.ok(!text.includes('Esquema listo; falta'));
  });
});
