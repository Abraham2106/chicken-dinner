// Suite de contrato reutilizable: cualquier implementación del puerto debe
// satisfacer estas assertions. Se ejecuta desde contract.test.ts con el runtime
// falso y puede reutilizarse con adaptadores reales.
// Documentación oficial: https://docs.fly.io/sprites/concepts/checkpoints

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CheckpointError, checkpointPath } from '../src/index.ts';
import { createFakeRuntime, type FakeRuntime } from '../src/testing.ts';

function expectCode(error: unknown, code: string): boolean {
  return error instanceof CheckpointError && error.code === code;
}

export function runCheckpointContractSuite(factory: () => FakeRuntime, label: string): void {
  test(`${label}: crear con comentario registra razón en la bitácora`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({
      comment: 'limpio antes de migrar',
      reason: 'migración de esquema sin rollback automático',
      actor: 'agente-1',
    });
    assert.match(info.id, /^v\d+$/);
    assert.equal(info.comment, 'limpio antes de migrar');
    const entries = await runtime.manager.ledger();
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.action, 'create');
    assert.equal(entries[0]?.reason, 'migración de esquema sin rollback automático');
    assert.equal(entries[0]?.actor, 'agente-1');
  });

  test(`${label}: crear sin comentario falla con error tipado`, async () => {
    const runtime = factory();
    await assert.rejects(
      () => runtime.manager.create({ comment: '   ' }),
      (error: unknown) => expectCode(error, 'invalid'),
    );
    assert.equal((await runtime.manager.ledger()).length, 0);
  });

  test(`${label}: listar devuelve los checkpoints creados`, async () => {
    const runtime = factory();
    const first = await runtime.manager.create({ comment: 'uno' });
    const second = await runtime.manager.create({ comment: 'dos' });
    const list = await runtime.manager.list();
    assert.deepEqual(list.map((item) => item.id), [first.id, second.id]);
  });

  test(`${label}: diff muestra cambios sin restaurar ni tocar archivos`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'base' });
    const oldPath = checkpointPath(info.id, '/etc/hosts');
    runtime.files.seed(oldPath, '127.0.0.1 localhost\n1.1.1.1 dns\n');
    runtime.files.seed('/etc/hosts', '127.0.0.1 localhost\n8.8.8.8 dns\n');

    const diff = await runtime.manager.diff({ id: info.id, path: '/etc/hosts' });
    assert.equal(diff.oldPath, oldPath);
    assert.equal(diff.newPath, '/etc/hosts');
    assert.equal(diff.hunks.length, 1);
    assert.match(diff.text, new RegExp(`^--- ${oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.match(diff.text, /@@ -1,2 \+1,2 @@/);
    assert.match(diff.text, /-1\.1\.1\.1 dns/);
    assert.match(diff.text, /\+8\.8\.8\.8 dns/);
    assert.equal(runtime.files.files.get('/etc/hosts'), '127.0.0.1 localhost\n8.8.8.8 dns\n');
    assert.deepEqual(runtime.control.restored, []);
  });

  test(`${label}: diff de archivo ausente es error, nunca diff vacío`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'base' });
    await assert.rejects(
      () => runtime.manager.diff({ id: info.id, path: '/etc/hosts' }),
      (error: unknown) => expectCode(error, 'not_found'),
    );
    await assert.rejects(
      () => runtime.manager.diff({ id: 'vX', path: '/etc/hosts' }),
      (error: unknown) => expectCode(error, 'invalid'),
    );
  });

  test(`${label}: restore exige frase de confirmación exacta`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'antes de restore' });
    await assert.rejects(
      () => runtime.manager.restore({
        id: info.id,
        reason: 'rollback',
        confirmation: { phrase: 'si', by: 'humano' },
      }),
      (error: unknown) => expectCode(error, 'confirmation_required'),
    );
    assert.deepEqual(runtime.control.restored, []);
    assert.equal((await runtime.manager.ledger()).length, 1);
  });

  test(`${label}: restore exige razón` , async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'base' });
    await assert.rejects(
      () => runtime.manager.restore({
        id: info.id,
        reason: '  ',
        confirmation: { phrase: `restore ${info.id}`, by: 'humano' },
      }),
      (error: unknown) => expectCode(error, 'invalid'),
    );
    assert.deepEqual(runtime.control.restored, []);
  });

  test(`${label}: restore confirmado escribe razón y confirmante`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'base' });
    const result = await runtime.manager.restore({
      id: info.id,
      reason: 'la migración rompió el arranque',
      actor: 'operador',
      confirmation: { phrase: `restore ${info.id}`, by: 'humano' },
    });
    assert.equal(result.id, info.id);
    assert.equal(result.entry.confirmation, `restore ${info.id}`);
    assert.deepEqual(runtime.control.restored, [info.id]);
    const entries = await runtime.manager.ledger();
    assert.deepEqual(entries.map((entry) => entry.action), ['create', 'restore']);
    assert.equal(entries[1]?.reason, 'la migración rompió el arranque');
    assert.equal(entries[1]?.actor, 'operador');
    assert.equal(entries[1]?.confirmation, `restore ${info.id}`);
  });

  test(`${label}: checkpoint previo al restore queda en la bitácora`, async () => {
    const runtime = factory();
    const info = await runtime.manager.create({ comment: 'base' });
    await runtime.manager.restore({
      id: info.id,
      reason: 'experimento fallido',
      checkpointBefore: { comment: 'estado antes del rollback' },
      confirmation: { phrase: `restore ${info.id}`, by: 'humano' },
    });
    const entries = await runtime.manager.ledger();
    assert.deepEqual(entries.map((entry) => entry.action), ['create', 'create', 'restore']);
    assert.equal(entries[1]?.comment, 'estado antes del rollback');
    assert.match(entries[1]?.reason ?? '', /antes de restaurar/);
  });

  test(`${label}: bitácora corrupta lanza error en vez de silenciarse`, async () => {
    const runtime = factory();
    runtime.files.seed(runtime.ledgerPath, '{"action":"create"}\n');
    await assert.rejects(
      () => runtime.manager.ledger(),
      (error: unknown) => expectCode(error, 'corrupt'),
    );
  });

  test(`${label}: bitácora vacía es solo ausencia de archivo`, async () => {
    const runtime = factory();
    assert.deepEqual(await runtime.manager.ledger(), []);
  });
}
