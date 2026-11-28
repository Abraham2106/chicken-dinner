import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const mode = process.argv[2];
const requested = process.argv.slice(3);

if (mode !== 'typecheck' && mode !== 'test') {
  console.error('Uso: node scripts/run-all.mjs <typecheck|test> [paquete...]');
  process.exit(1);
}

const available = readdirSync(join(root, 'packages'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const unknown = requested.filter((name) => !available.includes(name));
if (unknown.length > 0) {
  console.error(`Paquete(s) no encontrado(s): ${unknown.join(', ')}`);
  process.exit(1);
}

const selected = requested.length > 0 ? requested : available;
const keys = ['tests', 'pass', 'fail', 'skipped', 'todo'];

function parseCounts(output) {
  const text = String(output ?? '').replaceAll('\r\n', '\n');
  const counts = Object.fromEntries(keys.map((key) => [key, 0]));
  for (const key of keys) {
    const pattern = new RegExp(`^# ${key} (\\d+)$`, 'gm');
    let match;
    while ((match = pattern.exec(text)) !== null) {
      counts[key] = Number(match[1]);
    }
  }
  return counts;
}

let anyFailed = false;

for (const pkg of selected) {
  const started = performance.now();
  let result;
  if (mode === 'typecheck') {
    result = spawnSync(
      process.execPath,
      [join(root, 'toolchain/node_modules/typescript/bin/tsc'), '-p', `packages/${pkg}/tsconfig.json`],
      { cwd: root, encoding: 'utf8' },
    );
  } else {
    result = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=tap', `packages/${pkg}/test/**/*.test.ts`],
      { cwd: root, encoding: 'utf8' },
    );
  }
  const elapsed = Math.round(performance.now() - started);
  const counts = mode === 'test' ? parseCounts(result.stdout) : null;
  const failed =
    result.error !== undefined ||
    result.status !== 0 ||
    (counts !== null && (counts.tests === 0 || counts.fail > 0));

  const details = counts === null
    ? `${mode} ${elapsed}ms`
    : `${mode} ${elapsed}ms tests=${counts.tests} pass=${counts.pass} fail=${counts.fail} skipped=${counts.skipped} todo=${counts.todo}`;
  console.log(`${failed ? 'FALLA' : 'ok'} ${pkg} ${details}`);

  if (counts !== null && (counts.skipped > 0 || counts.todo > 0)) {
    console.log(`AVISO ${pkg} skipped=${counts.skipped} todo=${counts.todo}`);
  }

  if (failed) {
    console.error(`--- salida completa de ${pkg} (${mode}) ---`);
    console.error(result.stdout ?? '');
    console.error(result.stderr ?? '');
    if (result.error !== undefined) console.error(String(result.error));
    console.error(`--- fin de ${pkg} ---`);
    anyFailed = true;
  }
}

process.exitCode = anyFailed ? 1 : 0;
