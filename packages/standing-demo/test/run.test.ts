import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BondStore, DEFAULT_PARAMS, replay } from '../../standing-core/src/index.ts';
import { runDemo } from '../src/run.ts';

const packageDir = new URL('../', import.meta.url);

test('demo crea cinco pasos y controles negativos observados en un directorio temporal', async () => {
  const out = await mkdtemp(join(tmpdir(), 'standing-demo-'));
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = ((..._args: Parameters<typeof fetch>) => {
    fetchCalls += 1;
    throw new Error('fetch inesperado: el demo debe permanecer sin red');
  }) as typeof fetch;
  try {
    const result = await runDemo(out);
    assert.equal(result.steps.length, 5);
    assert.ok(result.steps.every((step) => step.passed), JSON.stringify(result.steps));
    const proof = JSON.parse(await readFile(join(out, 'proof', 'proof.json'), 'utf8')) as typeof result;
    const controls = proof.rows.filter((row) => row.section === 'Control negativo');
    assert.deepEqual(controls.map((row) => row.name), [
      'Agente raro (continuidad)', 'Contraparte nueva (primera compra)', 'Intento sobre el techo',
      'Invitación vencida', 'Invitación de otro servicio', 'Instrucción inyectada en datos del worker',
    ]);
    assert.ok(controls.every((row) => row.expected === 'bloqueado/pide aprobación' && row.passed), 'cada control ejecutado coincide semánticamente con el resultado esperado');
    assert.ok(proof.rows.every((row) => row.label === 'real' || row.label === 'sembrado' || row.label === 'simulado'), 'toda fila tiene etiqueta visible');
    assert.equal(fetchCalls, 0);
    const html = await readFile(join(out, 'proof', 'index.html'), 'utf8');
    assert.match(html, /Todos los servicios externos están simulados con dobles; ningún pago es real/);
    assert.match(html, /CONTROLES NEGATIVOS/);
    assert.match(html, /README del paquete en este repositorio/);
    assert.match(html, /qué escribió la IA/i);
    assert.match(html, /href="\.\.\/\.\.\/README\.md#escrito-por-ia"/);
    assert.match(html, /Juicios de Jev: grabado/);
    assert.match(html, /Sin red \(U-07\)/);
    assert.match(html, /class="ok"/);
    assert.equal(proof.passed, true);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(out, { recursive: true, force: true });
  }
});

test('pesos publicados vienen solo de reproducir los eventos desde cero y fixtures no fijan W', async () => {
  const seed = JSON.parse(await readFile(new URL('./fixtures/seed-events.json', packageDir), 'utf8')) as ConstructorParameters<typeof BondStore>[1] extends { events: infer E } ? E : never;
  assert.ok(Array.isArray(seed));
  const typedEvents = seed as NonNullable<ConstructorParameters<typeof BondStore>[1]>['events'];
  const computed = replay(typedEvents, DEFAULT_PARAMS);
  const out = await mkdtemp(join(tmpdir(), 'standing-replay-'));
  try {
    const result = await runDemo(out);
    assert.deepEqual(result.bonds.map(({ key, weight }) => [key, weight]), [...computed.values()].map((bond) => [bond.key, bond.W]));
    const fixtures = await Promise.all(['seed-events.json', 'jev-recorded.json'].map((name) => readFile(new URL(`./fixtures/${name}`, packageDir), 'utf8')));
    assert.ok(fixtures.every((fixture) => !/(?:"W"|"weight"|"bondWeight")\s*:/.test(fixture)), 'los fixtures no guardan pesos W');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
