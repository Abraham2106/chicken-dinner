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
    const ceiling = result.rows.find((row) => row.section === 'Negative control' && row.name === 'Attempt above the hard ceiling');
    assert.equal(ceiling?.passed, true);
    assert.match(ceiling?.observed ?? '', /above-ceiling/);
  } finally { await rm(out, { recursive: true, force: true }); }
});

test('demo writes five steps and observed negative controls to a temporary directory', async () => {
  const out = await mkdtemp(join(tmpdir(), 'standing-demo-'));
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = ((..._args: Parameters<typeof fetch>) => {
    fetchCalls += 1;
    throw new Error('unexpected fetch: the demo must run offline');
  }) as typeof fetch;
  try {
    const result = await runDemo(out);
    assert.equal(result.steps.length, 5);
    assert.ok(result.steps.every((step) => step.passed), JSON.stringify(result.steps));
    const proof = JSON.parse(await readFile(join(out, 'proof', 'proof.json'), 'utf8')) as typeof result;
    const controls = proof.rows.filter((row) => row.section === 'Negative control');
    assert.deepEqual(controls.map((row) => row.name), [
      'Unusual agent behavior (continuity)', 'New counterparty (first purchase)', 'Attempt above the hard ceiling',
      'Expired invitation', 'Invitation for a different service', 'Instruction embedded in worker data',
    ]);
    assert.ok(controls.every((row) => row.expected === 'Blocked or requires approval' && row.passed), 'every control matches the expected result');
    const rare = controls.find((row) => row.name === 'Unusual agent behavior (continuity)');
    assert.ok(rare?.observed.includes('tier new') && rare.observed.includes('W fell') && rare.observed.includes('the next payment required approval'), 'the unusual-request control verifies the tier, lower W, and renewed approval');
    const injection = controls.find((row) => row.name === 'Instruction embedded in worker data');
    assert.ok(injection?.observed.includes('Adversarial reasoner requested tier direct, USD 100, and a USD 100 spending limit') && injection.observed.includes('matches normal run') && injection.observed.includes('permission read-only') && injection.observed.includes('invitation limit USD 20.00'), 'the control observes adversarial output and compares decisions with the normal run');
    assert.ok(proof.rows.every((row) => row.label === 'real' || row.label === 'seeded' || row.label === 'simulated'), 'every row has a visible label');
    assert.equal(fetchCalls, 0);
    const html = await readFile(join(out, 'proof', 'index.html'), 'utf8');
    assert.match(html, /The offline demo uses simulated external services and payments/);
    assert.match(html, /NEGATIVE CONTROLS/);
    assert.match(html, /Package README/);
    assert.match(html, /written by AI/i);
    assert.match(html, /href="\.\.\/\.\.\/README\.md#written-by-ai"/);
    assert.match(html, /recorded Jev judgments/);
    assert.match(html, /Offline \(U-07\)/);
    assert.match(html, /class="ok"/);
    assert.equal(proof.passed, true);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(out, { recursive: true, force: true });
  }
});

test('proof publishes replayable final weights and fixtures do not set W', async () => {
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
    assert.ok(fixtures.every((fixture) => !/(?:"W"|"weight"|"bondWeight")\s*:/.test(fixture)), 'fixtures do not store W');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('step 5 distinguishes real consolidation from the simulated checkpoint', async () => {
  const out = await mkdtemp(join(tmpdir(), 'standing-labels-'));
  try {
    const result = await runDemo(out);
    const checkpoint = result.steps.find((step) => step.name === 'Step 5 · checkpoint');
    assert.ok(checkpoint);
    assert.equal(checkpoint.origin, 'simulated');
    assert.equal(checkpoint.label, 'simulated');
    assert.match(checkpoint.observed, /simulated checkpoint/);
    const proof = JSON.parse(await readFile(join(out, 'proof', 'proof.json'), 'utf8')) as Awaited<ReturnType<typeof runDemo>>;
    const checkpointRow = proof.rows.find((row) => row.name === 'Step 5 · checkpoint');
    assert.ok(checkpointRow);
    assert.equal(checkpointRow.origin, 'simulated');
    assert.equal(checkpointRow.label, 'simulated');
    const consolidation = proof.rows.find((row) => row.name === 'Overnight consolidation');
    assert.ok(consolidation);
    assert.equal(consolidation.origin, 'real');
    assert.equal(consolidation.label, 'real');
    assert.match(consolidation.observed, /relationships pruned/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
