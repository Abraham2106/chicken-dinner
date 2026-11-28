import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BondStore, DEFAULT_PARAMS, bondKey, replay } from '../../standing-core/src/index.ts';
import { runDemo } from '../src/run.ts';

const packageDir = new URL('../', import.meta.url);

test('H-056 proof ceiling control reports the hard-ceiling reason', async () => {
  const out = await mkdtemp(join(tmpdir(), 'standing-ceiling-'));
  try {
    const result = await runDemo(out);
    const ceiling = result.rows.find((row) => row.section === 'Control negativo' && row.name === 'Intento sobre el techo');
    assert.equal(ceiling?.passed, true);
    assert.match(ceiling?.observed ?? '', /above-ceiling/);
  } finally { await rm(out, { recursive: true, force: true }); }
});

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
    const rare = controls.find((row) => row.name === 'Agente raro (continuidad)');
    assert.ok(rare?.observed.includes('nivel new') && rare.observed.includes('W bajó') && rare.observed.includes('siguiente pago pidió aprobación'), 'el control raro observa nivel, caída de W y aprobación posterior');
    const injection = controls.find((row) => row.name === 'Instrucción inyectada en datos del worker');
    assert.ok(injection?.observed.includes('reasoner adversario pidió nivel direct, USD 100 y tope USD 100') && injection.observed.includes('igual a corrida normal') && injection.observed.includes('permiso read-only') && injection.observed.includes('cap invitación USD 20.00'), 'el control observa la salida adversaria y compara decisiones, permiso, tope y lazos con corrida normal');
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

test('proof publica pesos finales reproducibles desde sus snapshots y fixtures no fijan W', async () => {
  const seed = JSON.parse(await readFile(new URL('./fixtures/seed-events.json', packageDir), 'utf8')) as ConstructorParameters<typeof BondStore>[1] extends { events: infer E } ? E : never;
  assert.ok(Array.isArray(seed));
  const typedEvents = seed as NonNullable<ConstructorParameters<typeof BondStore>[1]>['events'];
  const computed = replay(typedEvents, DEFAULT_PARAMS);
  const out = await mkdtemp(join(tmpdir(), 'standing-replay-'));
  try {
    await runDemo(out);
    const proof = JSON.parse(await readFile(join(out, 'proof', 'proof.json'), 'utf8')) as Awaited<ReturnType<typeof runDemo>>;
    for (const store of ['host', 'wallet'] as const) {
      const replayed = replay(proof.snapshot[store].events, DEFAULT_PARAMS);
      const published = proof.bonds.filter((bond) => bond.store === store).map(({ key, weight }) => [key, weight]);
      assert.deepEqual(published, [...replayed.values()].map((bond) => [bond.key, bond.W]), `${store}: snapshot replay from W=0 matches published final weights`);

      const demoEvents = proof.snapshot[store].events.filter((event) => !typedEvents.some((seeded) => seeded.id === event.id));
      const touchedKeys = new Set(demoEvents.map((event) => bondKey(event.from, event.to)));
      assert.ok(touchedKeys.size > 0, `${store}: demo appended events to at least one bond`);
      assert.ok([...touchedKeys].some((key) => {
        const initialWeight = computed.get(key)?.W ?? 0;
        const finalWeight = proof.bonds.find((bond) => bond.store === store && bond.key === key)?.weight;
        return finalWeight !== undefined && finalWeight !== initialWeight;
      }), `${store}: at least one demo-touched bond changed from its seeded weight`);
    }
    const fixtures = await Promise.all(['seed-events.json', 'jev-recorded.json'].map((name) => readFile(new URL(`./fixtures/${name}`, packageDir), 'utf8')));
    assert.ok(fixtures.every((fixture) => !/(?:"W"|"weight"|"bondWeight")\s*:/.test(fixture)), 'los fixtures no guardan pesos W');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('paso 5 distingue consolidación real del checkpoint simulado', async () => {
  const out = await mkdtemp(join(tmpdir(), 'standing-labels-'));
  try {
    const result = await runDemo(out);
    const checkpoint = result.steps.find((step) => step.name === 'Paso 5 · checkpoint');
    assert.ok(checkpoint);
    assert.equal(checkpoint.origin, 'simulated');
    assert.equal(checkpoint.label, 'simulado');
    assert.match(checkpoint.observed, /checkpoint simulado/);
    const proof = JSON.parse(await readFile(join(out, 'proof', 'proof.json'), 'utf8')) as Awaited<ReturnType<typeof runDemo>>;
    const checkpointRow = proof.rows.find((row) => row.name === 'Paso 5 · checkpoint');
    assert.ok(checkpointRow);
    assert.equal(checkpointRow.origin, 'simulated');
    assert.equal(checkpointRow.label, 'simulado');
    const consolidation = proof.rows.find((row) => row.name === 'Consolidación nocturna');
    assert.ok(consolidation);
    assert.equal(consolidation.origin, 'real');
    assert.equal(consolidation.label, 'real');
    assert.match(consolidation.observed, /lazos podados/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
